import { EventEmitter } from "node:events";
import { AgentManager } from "../agents/manager.js";
import { ProcessSupervisor } from "../process/supervisor.js";
import type { HeartbeatSchedule, HeartbeatEvent } from "./types.js";
import type { CronJob } from "../config/schema.js";

export class HeartbeatRunner extends EventEmitter {
  // Key: `${agentId}:${cronJobId}` for cron jobs, or `${agentId}:__heartbeat__` for legacy
  private schedules = new Map<string, HeartbeatSchedule>();
  private running = false;
  private static instance: HeartbeatRunner | null = null;
  private cronJobsHash = new Map<string, string>();

  static getInstance(): HeartbeatRunner {
    if (!HeartbeatRunner.instance) {
      HeartbeatRunner.instance = new HeartbeatRunner();
    }
    return HeartbeatRunner.instance;
  }

  start(): void {
    if (this.running) return;
    this.running = true;

    const mgr = AgentManager.getInstance();
    const agents = mgr.getAllAgents();

    for (const agent of agents) {
      this.scheduleAgentCronJobs(agent.config.id);
    }

    // Listen for agent changes
    mgr.on("agent-event", (event) => {
      if (event.type === "agent:created" || event.type === "agent:updated") {
        this.scheduleAgentCronJobs(event.agentId);
      }
      if (event.type === "agent:removed") {
        this.unscheduleAgentCronJobs(event.agentId);
      }
    });

    console.log(`[heartbeat] Runner started with ${this.schedules.size} schedules`);
  }

  stop(): void {
    this.running = false;
    for (const [, schedule] of this.schedules) {
      if (schedule.timer) {
        clearTimeout(schedule.timer);
        schedule.timer = null;
      }
    }
    this.schedules.clear();
    this.cronJobsHash.clear();
    console.log("[heartbeat] Runner stopped");
  }

  /**
   * Schedule all enabled cron jobs for an agent.
   * Also handles legacy heartbeat config as a fallback.
   */
  scheduleAgentCronJobs(agentId: string): void {
    const mgr = AgentManager.getInstance();
    const state = mgr.getAgent(agentId);
    if (!state) return;

    const cronJobs = state.config.cronJobs ?? [];

    // Compute hash of cron job configs to detect actual changes
    const hash = JSON.stringify(cronJobs.map(cj => ({
      id: cj.id, enabled: cj.enabled, intervalMinutes: cj.intervalMinutes,
      taskMd: cj.taskMd, activeHours: cj.activeHours
    })));

    const prevHash = this.cronJobsHash.get(agentId);
    if (prevHash === hash && this.schedules.size > 0) {
      // Cron jobs haven't changed, don't reset timers
      return;
    }
    this.cronJobsHash.set(agentId, hash);

    // Clear all existing schedules for this agent now that we know config changed
    this.unscheduleAgentCronJobs(agentId);

    if (cronJobs.length > 0) {
      // Schedule each enabled cron job
      for (const cronJob of cronJobs) {
        if (cronJob.enabled) {
          this.scheduleCronJob(agentId, cronJob);
        }
      }
    } else if (state.config.heartbeat.enabled) {
      // Legacy fallback: treat the old heartbeat as a single schedule
      this.scheduleLegacyHeartbeat(agentId, state.config.heartbeat.intervalMinutes);
    }
  }

  /**
   * Remove all schedules for a given agent.
   */
  unscheduleAgentCronJobs(agentId: string): void {
    const keysToRemove: string[] = [];
    for (const [key, schedule] of this.schedules) {
      if (schedule.agentId === agentId) {
        if (schedule.timer) {
          clearTimeout(schedule.timer);
        }
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      this.schedules.delete(key);
    }
    this.cronJobsHash.delete(agentId);
  }

  /** @deprecated Use scheduleAgentCronJobs instead */
  scheduleAgent(agentId: string, intervalMinutes: number): void {
    this.scheduleLegacyHeartbeat(agentId, intervalMinutes);
  }

  /** @deprecated Use unscheduleAgentCronJobs instead */
  unscheduleAgent(agentId: string): void {
    this.unscheduleAgentCronJobs(agentId);
  }

  private scheduleCronJob(agentId: string, cronJob: CronJob): void {
    const scheduleKey = `${agentId}:${cronJob.id}`;
    const intervalMs = cronJob.intervalMinutes * 60 * 1000;

    const schedule: HeartbeatSchedule = {
      agentId,
      cronJobId: cronJob.id,
      cronJobName: cronJob.name,
      intervalMs,
      nextRunAt: Date.now() + intervalMs,
      enabled: true,
      timer: null,
    };

    schedule.timer = setTimeout(() => this.tick(agentId, cronJob.id), intervalMs);
    this.schedules.set(scheduleKey, schedule);
    console.log(`[heartbeat] Scheduled cron job "${cronJob.name}" (${cronJob.id}) for agent ${agentId} every ${cronJob.intervalMinutes}m`);
  }

  private scheduleLegacyHeartbeat(agentId: string, intervalMinutes: number): void {
    const scheduleKey = `${agentId}:__heartbeat__`;
    const intervalMs = intervalMinutes * 60 * 1000;

    const schedule: HeartbeatSchedule = {
      agentId,
      cronJobId: "__heartbeat__",
      cronJobName: "Legacy Heartbeat",
      intervalMs,
      nextRunAt: Date.now() + intervalMs,
      enabled: true,
      timer: null,
    };

    schedule.timer = setTimeout(() => this.tick(agentId, "__heartbeat__"), intervalMs);
    this.schedules.set(scheduleKey, schedule);
    console.log(`[heartbeat] Scheduled legacy heartbeat for agent ${agentId} every ${intervalMinutes}m`);
  }

  async triggerNow(agentId: string, cronJobId?: string): Promise<void> {
    await this.tick(agentId, cronJobId ?? "__heartbeat__");
  }

  getSchedules(): HeartbeatSchedule[] {
    return Array.from(this.schedules.values()).map((s) => ({
      ...s,
      timer: null, // Don't expose timer handle
    }));
  }

  private async tick(agentId: string, cronJobId: string): Promise<void> {
    const scheduleKey = `${agentId}:${cronJobId}`;
    const schedule = this.schedules.get(scheduleKey);
    if (!schedule || !this.running) return;

    this.emitEvent({ type: "heartbeat:tick", agentId, timestamp: Date.now() });

    // Safety: check if agent is stuck in heartbeat/running status from a previous run
    const mgr = AgentManager.getInstance();
    const agentState = mgr.getAgent(agentId);
    if (agentState && (agentState.status === "heartbeat" || agentState.status === "running")) {
      const stuckThresholdMs = schedule.intervalMs * 2;
      const lastHeartbeat = agentState.lastHeartbeat ?? 0;
      if (Date.now() - lastHeartbeat > stuckThresholdMs) {
        const stuckStatus = agentState.status;
        console.warn(`[heartbeat] Agent ${agentId} appears stuck in "${stuckStatus}" status for ${Math.round((Date.now() - lastHeartbeat) / 1000)}s. Resetting to idle.`);
        ProcessSupervisor.getInstance().killByAgent(agentId);
        agentState.status = "idle";
        agentState.currentRunId = null;
        agentState.activeCronJobId = null;
        agentState.lastError = `Reset from stuck "${stuckStatus}" state`;
      } else {
        // Agent is busy but not stuck yet - skip this tick
        this.emitEvent({
          type: "heartbeat:skip",
          agentId,
          timestamp: Date.now(),
          reason: "Agent busy",
        });
        if (this.running && schedule.enabled) {
          schedule.nextRunAt = Date.now() + schedule.intervalMs;
          schedule.timer = setTimeout(() => this.tick(agentId, cronJobId), schedule.intervalMs);
        }
        return;
      }
    }

    try {
      let result;

      if (cronJobId === "__heartbeat__") {
        // Legacy heartbeat path
        result = await mgr.runHeartbeat(agentId);
      } else {
        // Cron job path
        result = await mgr.runCronJob(agentId, cronJobId);
      }

      if (result) {
        this.emitEvent({
          type: "heartbeat:complete",
          agentId,
          timestamp: Date.now(),
          data: {
            cronJobId,
            isHeartbeatOk: result.isHeartbeatOk,
            response: result.response,
          },
        });
      } else {
        this.emitEvent({
          type: "heartbeat:skip",
          agentId,
          timestamp: Date.now(),
          reason: "Agent busy or cron job disabled",
        });
      }
    } catch (err) {
      this.emitEvent({
        type: "heartbeat:error",
        agentId,
        timestamp: Date.now(),
        reason: err instanceof Error ? err.message : String(err),
      });
    }

    // Reschedule
    if (this.running && schedule.enabled) {
      schedule.nextRunAt = Date.now() + schedule.intervalMs;
      schedule.timer = setTimeout(() => this.tick(agentId, cronJobId), schedule.intervalMs);
    }
  }

  private emitEvent(event: HeartbeatEvent): void {
    this.emit("heartbeat-event", event);
  }
}
