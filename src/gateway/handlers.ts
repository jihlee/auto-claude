import { AgentManager } from "../agents/manager.js";
import { HeartbeatRunner } from "../heartbeat/runner.js";
import { ProcessSupervisor } from "../process/supervisor.js";
import { loadConfig, saveConfig } from "../config/store.js";
import { readWorkspaceFile, writeWorkspaceFile } from "../agents/workspace.js";
import { refreshAgentRegistry } from "../agents/discovery.js";
import type { AgentConfig } from "../config/schema.js";
import { makeResponse, makeError, ErrorCodes, type GatewayRequest } from "./protocol.js";
import { MessageStore } from "../messaging/store.js";
import { SharedMemory } from "../memory/shared-store.js";
import { TeamManager } from "../orchestration/team.js";
import { PipelineManager } from "../orchestration/pipeline.js";
import { runCoordinatedTask } from "../orchestration/coordinator.js";

type HandlerFn = (req: GatewayRequest) => Promise<unknown> | unknown;

const handlers = new Map<string, HandlerFn>();

function register(method: string, handler: HandlerFn): void {
  handlers.set(method, handler);
}

export function getHandler(method: string): HandlerFn | undefined {
  return handlers.get(method);
}

export function getMethodList(): string[] {
  return Array.from(handlers.keys());
}

// ── Health & Status ──

register("health", () => {
  const mgr = AgentManager.getInstance();
  const agents = mgr.getAllAgents();
  const running = ProcessSupervisor.getInstance().getRunning();
  return {
    status: "ok",
    uptime: process.uptime(),
    agents: agents.length,
    running: running.length,
    memoryMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
  };
});

register("status", () => {
  const mgr = AgentManager.getInstance();
  const hb = HeartbeatRunner.getInstance();
  return {
    agents: mgr.getAllAgents().map((a) => ({
      id: a.config.id,
      name: a.config.name,
      status: a.status,
      model: a.config.model,
      role: a.config.role ?? "custom",
      team: a.config.team,
      lastHeartbeat: a.lastHeartbeat,
      lastHeartbeatResult: a.lastHeartbeatResult,
      lastActivity: a.lastActivity,
      lastError: a.lastError,
      runCount: a.runCount,
      heartbeatCount: a.heartbeatCount,
      heartbeatEnabled: a.config.heartbeat.enabled,
      heartbeatInterval: a.config.heartbeat.intervalMinutes,
    })),
    heartbeat: {
      schedules: hb.getSchedules().map((s) => ({
        agentId: s.agentId,
        intervalMs: s.intervalMs,
        nextRunAt: s.nextRunAt,
        enabled: s.enabled,
      })),
    },
    processes: ProcessSupervisor.getInstance().getRunning().map((r) => ({
      id: r.id,
      agentId: r.agentId,
      state: r.state,
      pid: r.pid,
      startedAt: r.startedAt,
    })),
    teams: TeamManager.getInstance().getAllTeams(),
    pipelines: PipelineManager.getInstance().getAllPipelines().length,
    messages: MessageStore.getInstance().getAll(0).length,
    sharedMemory: SharedMemory.getInstance().list().length,
  };
});

// ── Agent Management ──

register("agents.list", () => {
  return AgentManager.getInstance().getAllAgents().map((a) => ({
    id: a.config.id,
    name: a.config.name,
    model: a.config.model,
    role: a.config.role ?? "custom",
    team: a.config.team,
    capabilities: a.config.capabilities,
    status: a.status,
    heartbeat: a.config.heartbeat,
    lastHeartbeat: a.lastHeartbeat,
    lastActivity: a.lastActivity,
    lastError: a.lastError,
    runCount: a.runCount,
    heartbeatCount: a.heartbeatCount,
    createdAt: a.config.createdAt,
  }));
});

register("agents.get", (req) => {
  const { agentId } = req.params as { agentId: string };
  const agent = AgentManager.getInstance().getAgent(agentId);
  if (!agent) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };
  return agent;
});

register("agents.create", (req) => {
  const params = req.params as Record<string, unknown>;
  const state = AgentManager.getInstance().createAgent(params as Partial<AgentConfig> & { name: string });
  return { id: state.config.id, name: state.config.name };
});

register("agents.update", (req) => {
  const { agentId, ...updates } = req.params as { agentId: string } & Record<string, unknown>;
  const state = AgentManager.getInstance().updateAgentConfig(agentId, updates);
  if (!state) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };
  return { id: state.config.id, updated: true };
});

register("agents.remove", (req) => {
  const { agentId } = req.params as { agentId: string };
  const removed = AgentManager.getInstance().removeAgentById(agentId);
  if (!removed) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };
  return { removed: true };
});

// ── Agent Runs ──

register("agents.run", async (req) => {
  const { agentId, prompt } = req.params as { agentId: string; prompt: string };
  if (!prompt?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "Prompt is required" };
  const log = await AgentManager.getInstance().runTask(agentId, prompt);
  if (!log) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found or busy" };
  return log;
});

register("agents.abort", (req) => {
  const { agentId } = req.params as { agentId: string };
  ProcessSupervisor.getInstance().killByAgent(agentId);
  return { aborted: true };
});

// ── Heartbeat ──

register("heartbeat.trigger", async (req) => {
  const { agentId } = req.params as { agentId: string };
  await HeartbeatRunner.getInstance().triggerNow(agentId);
  return { triggered: true };
});

register("heartbeat.schedules", () => {
  return HeartbeatRunner.getInstance().getSchedules().map((s) => ({
    agentId: s.agentId,
    intervalMs: s.intervalMs,
    nextRunAt: s.nextRunAt,
    enabled: s.enabled,
  }));
});

// ── Logs ──

register("logs.list", (req) => {
  const { agentId, limit } = (req.params ?? {}) as { agentId?: string; limit?: number };
  return AgentManager.getInstance().getLogs(agentId, limit);
});

// ── Workspace ──

register("workspace.read", (req) => {
  const { agentId, filename } = req.params as { agentId: string; filename: string };
  const content = readWorkspaceFile(agentId, filename);
  return { filename, content };
});

register("workspace.write", (req) => {
  const { agentId, filename, content } = req.params as {
    agentId: string;
    filename: string;
    content: string;
  };
  writeWorkspaceFile(agentId, filename, content);
  return { written: true };
});

// ── Config ──

register("config.get", () => {
  return loadConfig();
});

register("config.set", (req) => {
  const config = req.params as Record<string, unknown>;
  const current = loadConfig();
  saveConfig({ ...current, ...config });
  return { saved: true };
});

// ── Messaging ──

register("messages.send", (req) => {
  const { from, to, content, type } = req.params as {
    from: string;
    to: string;
    content: string;
    type?: "message" | "delegation";
  };
  if (!from || !to || !content) throw { code: ErrorCodes.BAD_REQUEST, message: "from, to, content required" };
  const msg = MessageStore.getInstance().send(from, to, content, type ?? "message");
  return msg;
});

register("messages.inbox", (req) => {
  const { agentId, unreadOnly } = req.params as { agentId: string; unreadOnly?: boolean };
  return MessageStore.getInstance().getInbox(agentId, unreadOnly);
});

register("messages.outbox", (req) => {
  const { agentId } = req.params as { agentId: string };
  return MessageStore.getInstance().getOutbox(agentId);
});

register("messages.all", (req) => {
  const { limit } = (req.params ?? {}) as { limit?: number };
  return MessageStore.getInstance().getAll(limit);
});

register("messages.broadcast", (req) => {
  const { from, content } = req.params as { from: string; content: string };
  return MessageStore.getInstance().broadcast(from, content);
});

// ── Teams ──

register("teams.create", (req) => {
  const { name, description } = req.params as { name: string; description?: string };
  if (!name?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "name required" };
  return TeamManager.getInstance().createTeam(name, description);
});

register("teams.list", () => {
  return TeamManager.getInstance().getAllTeams();
});

register("teams.get", (req) => {
  const { teamId } = req.params as { teamId: string };
  const team = TeamManager.getInstance().getTeam(teamId);
  if (!team) throw { code: ErrorCodes.NOT_FOUND, message: "Team not found" };
  return team;
});

register("teams.addMember", (req) => {
  const { teamId, agentId } = req.params as { teamId: string; agentId: string };
  const ok = TeamManager.getInstance().addMember(teamId, agentId);
  if (!ok) throw { code: ErrorCodes.BAD_REQUEST, message: "Failed to add member" };
  return { added: true };
});

register("teams.removeMember", (req) => {
  const { teamId, agentId } = req.params as { teamId: string; agentId: string };
  const ok = TeamManager.getInstance().removeMember(teamId, agentId);
  if (!ok) throw { code: ErrorCodes.NOT_FOUND, message: "Member not found" };
  return { removed: true };
});

register("teams.setCoordinator", (req) => {
  const { teamId, agentId } = req.params as { teamId: string; agentId: string };
  const ok = TeamManager.getInstance().setCoordinator(teamId, agentId);
  if (!ok) throw { code: ErrorCodes.NOT_FOUND, message: "Team not found" };
  return { coordinator: agentId };
});

register("teams.disband", (req) => {
  const { teamId } = req.params as { teamId: string };
  const ok = TeamManager.getInstance().disbandTeam(teamId);
  if (!ok) throw { code: ErrorCodes.NOT_FOUND, message: "Team not found" };
  return { disbanded: true };
});

register("teams.members", (req) => {
  const { teamId } = req.params as { teamId: string };
  return TeamManager.getInstance().getTeamMembers(teamId).map((a) => ({
    id: a.config.id,
    name: a.config.name,
    role: a.config.role,
    status: a.status,
  }));
});

register("teams.run", async (req) => {
  const { teamId, task, maxRounds } = req.params as { teamId: string; task: string; maxRounds?: number };
  if (!task?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "task required" };
  return runCoordinatedTask(teamId, task, { maxRounds });
});

// ── Pipelines ──

register("pipelines.create", (req) => {
  const { name, steps, description } = req.params as {
    name: string;
    steps: { agentId: string; promptTemplate: string; name?: string }[];
    description?: string;
  };
  if (!name || !steps?.length) throw { code: ErrorCodes.BAD_REQUEST, message: "name and steps required" };
  return PipelineManager.getInstance().createPipeline(name, steps, description);
});

register("pipelines.list", () => {
  return PipelineManager.getInstance().getAllPipelines();
});

register("pipelines.get", (req) => {
  const { pipelineId } = req.params as { pipelineId: string };
  const pipeline = PipelineManager.getInstance().getPipeline(pipelineId);
  if (!pipeline) throw { code: ErrorCodes.NOT_FOUND, message: "Pipeline not found" };
  return pipeline;
});

register("pipelines.remove", (req) => {
  const { pipelineId } = req.params as { pipelineId: string };
  const ok = PipelineManager.getInstance().removePipeline(pipelineId);
  if (!ok) throw { code: ErrorCodes.NOT_FOUND, message: "Pipeline not found" };
  return { removed: true };
});

register("pipelines.run", async (req) => {
  const { pipelineId, input } = req.params as { pipelineId: string; input: string };
  if (!input?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "input required" };
  return PipelineManager.getInstance().executePipeline(pipelineId, input);
});

register("pipelines.runs", (req) => {
  const { pipelineId, limit } = (req.params ?? {}) as { pipelineId?: string; limit?: number };
  return PipelineManager.getInstance().getRuns(pipelineId, limit);
});

// ── Shared Memory ──

register("memory.get", (req) => {
  const { key } = req.params as { key: string };
  return SharedMemory.getInstance().getEntry(key) ?? null;
});

register("memory.set", (req) => {
  const { key, value, setBy } = req.params as { key: string; value: unknown; setBy: string };
  return SharedMemory.getInstance().set(key, value, setBy ?? "user");
});

register("memory.delete", (req) => {
  const { key } = req.params as { key: string };
  return { deleted: SharedMemory.getInstance().delete(key, "user") };
});

register("memory.list", () => {
  return SharedMemory.getInstance().list();
});

register("memory.search", (req) => {
  const { prefix } = req.params as { prefix: string };
  return SharedMemory.getInstance().search(prefix);
});

// ── Discovery ──

register("discovery.refresh", () => {
  refreshAgentRegistry();
  return { refreshed: true };
});

// ── Methods List ──

register("methods", () => {
  return getMethodList();
});
