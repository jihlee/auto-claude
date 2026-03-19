import { nanoid } from "nanoid";
import { EventEmitter } from "node:events";
import type { AgentConfig } from "../config/schema.js";
import { AgentConfigSchema } from "../config/schema.js";
import { loadConfig, saveConfig, addAgent, removeAgent, updateAgent } from "../config/store.js";
import { initAgentWorkspace } from "./workspace.js";
import type { AgentState, AgentEvent, AgentRunLog } from "./types.js";
import { runClaudeCodeCli, readHeartbeatMd } from "../process/cli-runner.js";
import { ProcessSupervisor } from "../process/supervisor.js";
import { parseDirectives, routeDirectives } from "../messaging/router.js";
import { MessageStore } from "../messaging/store.js";
import { SharedMemory } from "../memory/shared-store.js";
import { buildRoleSystemPrompt, type AgentRole } from "./roles.js";
import { insertAgentRun, queryAgentRuns } from "../storage/db.js";

export class AgentManager extends EventEmitter {
  private agents = new Map<string, AgentState>();
  private logs: AgentRunLog[] = [];
  private static instance: AgentManager | null = null;

  static getInstance(): AgentManager {
    if (!AgentManager.instance) {
      AgentManager.instance = new AgentManager();
    }
    return AgentManager.instance;
  }

  initialize(): void {
    const config = loadConfig();
    for (const agentConfig of config.agents) {
      this.agents.set(agentConfig.id, {
        config: agentConfig,
        status: "idle",
        lastHeartbeat: null,
        lastHeartbeatResult: null,
        lastActivity: null,
        lastError: null,
        runCount: 0,
        heartbeatCount: 0,
        currentRunId: null,
        activeCronJobId: null,
      });
    }
  }

  createAgent(input: Record<string, unknown> & { name: string }): AgentState {
    const id = typeof input.id === "string" ? input.id : nanoid(8);
    const now = new Date().toISOString();
    const config = AgentConfigSchema.parse({
      ...input,
      id,
      createdAt: now,
    });

    addAgent(config);
    initAgentWorkspace(config);

    const state: AgentState = {
      config,
      status: "idle",
      lastHeartbeat: null,
      lastHeartbeatResult: null,
      lastActivity: null,
      lastError: null,
      runCount: 0,
      heartbeatCount: 0,
      currentRunId: null,
      activeCronJobId: null,
    };

    this.agents.set(id, state);
    this.emitEvent({ type: "agent:created", agentId: id, timestamp: Date.now(), data: config });
    return state;
  }

  removeAgentById(agentId: string): boolean {
    ProcessSupervisor.getInstance().killByAgent(agentId);
    this.agents.delete(agentId);
    const removed = removeAgent(agentId);
    if (removed) {
      this.emitEvent({ type: "agent:removed", agentId, timestamp: Date.now(), data: {} });
    }
    return removed;
  }

  updateAgentConfig(agentId: string, updates: Partial<AgentConfig>): AgentState | null {
    const state = this.agents.get(agentId);
    if (!state) return null;

    const updated = updateAgent(agentId, updates);
    if (!updated) return null;

    state.config = updated;
    this.emitEvent({ type: "agent:updated", agentId, timestamp: Date.now(), data: updated });
    return state;
  }

  getAgent(agentId: string): AgentState | null {
    return this.agents.get(agentId) ?? null;
  }

  getAllAgents(): AgentState[] {
    return Array.from(this.agents.values());
  }

  /**
   * Build context to inject into agent prompts: pending messages, shared memory, role info.
   */
  private buildAgentContext(agentId: string): string {
    const state = this.agents.get(agentId);
    if (!state) return "";

    const sections: string[] = [];

    // Role context
    const role = (state.config.role ?? "custom") as AgentRole;
    const peers = this.getAllAgents()
      .filter((a) => a.config.id !== agentId)
      .map((a) => ({
        name: a.config.name,
        role: a.config.role ?? "custom",
        id: a.config.id,
      }));
    sections.push(buildRoleSystemPrompt(role, state.config.name, state.config.projectId, peers));

    // Pending messages
    const msgStore = MessageStore.getInstance();
    const inbox = msgStore.getInbox(agentId, true);
    if (inbox.length > 0) {
      sections.push("\n## Pending Messages");
      for (const msg of inbox.slice(-5)) {
        sections.push(`[From ${msg.from}] (${msg.type}): ${msg.content.slice(0, 500)}`);
        msgStore.markRead(msg.id);
      }
    }

    // Shared memory summary
    const memSummary = SharedMemory.getInstance().buildContextSummary(10);
    if (memSummary) {
      sections.push("\n" + memSummary);
    }

    return sections.join("\n");
  }

  async runTask(agentId: string, prompt: string, opts?: { sessionId?: string; persistSession?: boolean }): Promise<AgentRunLog | null> {
    const state = this.agents.get(agentId);
    if (!state) return null;
    if (state.status === "running" || state.status === "heartbeat") {
      throw new Error(`Agent ${agentId} is already running`);
    }

    state.status = "running";
    state.lastActivity = Date.now();
    const runId = nanoid(8);
    state.currentRunId = runId;
    this.emitEvent({ type: "agent:run:start", agentId, timestamp: Date.now(), data: { prompt } });

    // Enrich prompt with multi-agent context
    const context = this.buildAgentContext(agentId);
    const enrichedPrompt = context ? `${context}\n\n---\n\n${prompt}` : prompt;

    let outputBuffer = "";
    try {
      const result = await runClaudeCodeCli({
        agent: state.config,
        prompt: enrichedPrompt,
        sessionId: opts?.sessionId,
        persistSession: opts?.persistSession,
        appendSystemPrompt: context ? "You are part of a multi-agent system. You can communicate with other agents using MESSAGE:, DELEGATE:, MEMORY_SET:, and MEMORY_GET: directives." : undefined,
        onOutput: (chunk) => {
          outputBuffer += chunk;
          this.emitEvent({
            type: "agent:run:output",
            agentId,
            timestamp: Date.now(),
            data: { chunk, buffer: outputBuffer },
          });
        },
      });

      state.status = "idle";
      state.runCount++;
      state.currentRunId = null;
      state.lastActivity = Date.now();

      // Parse and route inter-agent directives from output
      const directives = parseDirectives(result.response);
      if (directives.length > 0) {
        routeDirectives(agentId, directives).catch((err) => {
          console.error(`[manager] Directive routing failed for ${agentId}:`, err);
        });
      }

      const log: AgentRunLog = {
        id: runId,
        agentId,
        type: "task",
        prompt,
        response: result.response,
        isHeartbeatOk: false,
        startedAt: result.record.startedAt,
        completedAt: result.record.exitedAt ?? Date.now(),
        exitCode: result.record.exitCode,
        error: result.record.error,
      };

      this.addLog(log);
      this.emitEvent({ type: "agent:run:complete", agentId, timestamp: Date.now(), data: log });
      return log;
    } catch (err) {
      state.status = "error";
      state.lastError = err instanceof Error ? err.message : String(err);
      state.currentRunId = null;
      this.emitEvent({
        type: "agent:run:error",
        agentId,
        timestamp: Date.now(),
        data: { error: state.lastError },
      });
      return null;
    }
  }

  async runHeartbeat(agentId: string): Promise<AgentRunLog | null> {
    const state = this.agents.get(agentId);
    if (!state) return null;
    if (state.status === "running" || state.status === "heartbeat") {
      return null; // Skip if busy
    }

    // Check if heartbeat is enabled
    if (!state.config.heartbeat.enabled) return null;

    // Check active hours
    if (state.config.heartbeat.activeHours) {
      const hour = new Date().getHours();
      const { start, end } = state.config.heartbeat.activeHours;
      if (start <= end) {
        if (hour < start || hour >= end) return null;
      } else {
        // Wraps around midnight
        if (hour < start && hour >= end) return null;
      }
    }

    // Read HEARTBEAT.md
    const heartbeatContent = readHeartbeatMd(agentId);
    if (!heartbeatContent) return null;

    state.status = "heartbeat";
    state.lastHeartbeat = Date.now();
    const runId = nanoid(8);
    state.currentRunId = runId;
    this.emitEvent({ type: "agent:heartbeat", agentId, timestamp: Date.now(), data: { phase: "start" } });

    const prompt = state.config.heartbeat.prompt + "\n\n---\n\nHEARTBEAT.md contents:\n\n" + heartbeatContent;

    try {
      const result = await runClaudeCodeCli({
        agent: state.config,
        prompt,
      });

      state.status = "idle";
      state.heartbeatCount++;
      state.currentRunId = null;
      state.lastHeartbeatResult = result.isHeartbeatOk ? "HEARTBEAT_OK" : result.response;

      const log: AgentRunLog = {
        id: runId,
        agentId,
        type: "heartbeat",
        prompt,
        response: result.response,
        isHeartbeatOk: result.isHeartbeatOk,
        startedAt: result.record.startedAt,
        completedAt: result.record.exitedAt ?? Date.now(),
        exitCode: result.record.exitCode,
        error: result.record.error,
      };

      this.addLog(log);
      this.emitEvent({
        type: "agent:heartbeat",
        agentId,
        timestamp: Date.now(),
        data: { phase: "complete", result: log },
      });
      return log;
    } catch (err) {
      state.status = "error";
      state.lastError = err instanceof Error ? err.message : String(err);
      state.currentRunId = null;
      this.emitEvent({
        type: "agent:run:error",
        agentId,
        timestamp: Date.now(),
        data: { error: state.lastError },
      });
      return null;
    }
  }

  async runCronJob(agentId: string, cronJobId: string): Promise<AgentRunLog | null> {
    const state = this.agents.get(agentId);
    if (!state) return null;
    if (state.status === "running" || state.status === "heartbeat") {
      return null; // Skip if busy
    }

    const cronJob = (state.config.cronJobs ?? []).find((cj) => cj.id === cronJobId);
    if (!cronJob) return null;
    if (!cronJob.enabled) return null;

    // Check active hours if set
    if (cronJob.activeHours) {
      const hour = new Date().getHours();
      const { start, end } = cronJob.activeHours;
      if (start <= end) {
        if (hour < start || hour >= end) return null;
      } else {
        if (hour < start && hour >= end) return null;
      }
    }

    // Use the cron job's taskMd as the prompt
    const prompt = cronJob.taskMd || `Cron job "${cronJob.name}" triggered. No task description provided.`;

    // Calculate timeout: cap at 80% of the cron interval, minimum 60s, max agent timeout
    const cronIntervalMs = cronJob.intervalMinutes * 60 * 1000;
    const cronTimeout = Math.max(60_000, Math.min(cronIntervalMs * 0.8, state.config.timeoutMs));

    state.status = "heartbeat";
    state.lastHeartbeat = Date.now();
    state.activeCronJobId = cronJobId;
    const runId = nanoid(8);
    state.currentRunId = runId;
    this.emitEvent({ type: "agent:heartbeat", agentId, timestamp: Date.now(), data: { phase: "start", cronJobId, cronJobName: cronJob.name } });

    try {
      const result = await runClaudeCodeCli({
        agent: { ...state.config, timeoutMs: cronTimeout },
        prompt,
      });

      state.status = "idle";
      state.heartbeatCount++;
      state.currentRunId = null;
      state.activeCronJobId = null;
      state.lastHeartbeatResult = result.isHeartbeatOk ? "HEARTBEAT_OK" : result.response;

      const log: AgentRunLog = {
        id: runId,
        agentId,
        type: "heartbeat",
        prompt,
        response: result.response,
        isHeartbeatOk: result.isHeartbeatOk,
        startedAt: result.record.startedAt,
        completedAt: result.record.exitedAt ?? Date.now(),
        exitCode: result.record.exitCode,
        error: result.record.error,
      };

      this.addLog(log);
      this.emitEvent({
        type: "agent:heartbeat",
        agentId,
        timestamp: Date.now(),
        data: { phase: "complete", cronJobId, result: log },
      });
      return log;
    } catch (err) {
      state.status = "error";
      state.lastError = err instanceof Error ? err.message : String(err);
      state.currentRunId = null;
      state.activeCronJobId = null;
      this.emitEvent({
        type: "agent:run:error",
        agentId,
        timestamp: Date.now(),
        data: { error: state.lastError },
      });
      return null;
    }
  }

  getLogs(agentId?: string, limit = 50): AgentRunLog[] {
    try {
      return queryAgentRuns(agentId, limit);
    } catch {
      // Fallback to in-memory if DB fails
      let logs = this.logs;
      if (agentId) {
        logs = logs.filter((l) => l.agentId === agentId);
      }
      return logs.slice(-limit);
    }
  }

  private static readonly MAX_IN_MEMORY_LOGS = 200;

  private addLog(log: AgentRunLog): void {
    this.logs.push(log);
    if (this.logs.length > AgentManager.MAX_IN_MEMORY_LOGS) {
      this.logs = this.logs.slice(-AgentManager.MAX_IN_MEMORY_LOGS);
    }
    try {
      insertAgentRun(log);
    } catch (err) {
      console.error("[manager] Failed to persist run log:", err);
    }
  }

  private emitEvent(event: AgentEvent): void {
    this.emit("agent-event", event);
  }
}
