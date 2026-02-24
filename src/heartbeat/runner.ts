import { EventEmitter } from "node:events";
import { AgentManager } from "../agents/manager.js";
import type { HeartbeatSchedule, HeartbeatEvent } from "./types.js";

export class HeartbeatRunner extends EventEmitter {
  private schedules = new Map<string, HeartbeatSchedule>();
  private running = false;
  private static instance: HeartbeatRunner | null = null;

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
      if (agent.config.heartbeat.enabled) {
        this.scheduleAgent(agent.config.id, agent.config.heartbeat.intervalMinutes);
      }
    }

    // Listen for agent changes
    mgr.on("agent-event", (event) => {
      if (event.type === "agent:created" || event.type === "agent:updated") {
        const state = mgr.getAgent(event.agentId);
        if (state?.config.heartbeat.enabled) {
          this.scheduleAgent(state.config.id, state.config.heartbeat.intervalMinutes);
        } else {
          this.unscheduleAgent(event.agentId);
        }
      }
      if (event.type === "agent:removed") {
        this.unscheduleAgent(event.agentId);
      }
    });

    console.log(`[heartbeat] Runner started with ${this.schedules.size} agents`);
  }

  stop(): void {
    this.running = false;
    for (const [id, schedule] of this.schedules) {
      if (schedule.timer) {
        clearTimeout(schedule.timer);
        schedule.timer = null;
      }
    }
    this.schedules.clear();
    console.log("[heartbeat] Runner stopped");
  }

  scheduleAgent(agentId: string, intervalMinutes: number): void {
    // Clear existing
    this.unscheduleAgent(agentId);

    const intervalMs = intervalMinutes * 60 * 1000;
    const schedule: HeartbeatSchedule = {
      agentId,
      intervalMs,
      nextRunAt: Date.now() + intervalMs,
      enabled: true,
      timer: null,
    };

    schedule.timer = setTimeout(() => this.tick(agentId), intervalMs);
    this.schedules.set(agentId, schedule);
    console.log(`[heartbeat] Scheduled agent ${agentId} every ${intervalMinutes}m`);
  }

  unscheduleAgent(agentId: string): void {
    const schedule = this.schedules.get(agentId);
    if (schedule?.timer) {
      clearTimeout(schedule.timer);
    }
    this.schedules.delete(agentId);
  }

  async triggerNow(agentId: string): Promise<void> {
    await this.tick(agentId);
  }

  getSchedules(): HeartbeatSchedule[] {
    return Array.from(this.schedules.values()).map((s) => ({
      ...s,
      timer: null, // Don't expose timer handle
    }));
  }

  private async tick(agentId: string): Promise<void> {
    const schedule = this.schedules.get(agentId);
    if (!schedule || !this.running) return;

    this.emitEvent({ type: "heartbeat:tick", agentId, timestamp: Date.now() });

    try {
      const mgr = AgentManager.getInstance();
      const result = await mgr.runHeartbeat(agentId);

      if (result) {
        this.emitEvent({
          type: "heartbeat:complete",
          agentId,
          timestamp: Date.now(),
          data: {
            isHeartbeatOk: result.isHeartbeatOk,
            response: result.response,
          },
        });
      } else {
        this.emitEvent({
          type: "heartbeat:skip",
          agentId,
          timestamp: Date.now(),
          reason: "Agent busy or heartbeat disabled",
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
      schedule.timer = setTimeout(() => this.tick(agentId), schedule.intervalMs);
    }
  }

  private emitEvent(event: HeartbeatEvent): void {
    this.emit("heartbeat-event", event);
  }
}
