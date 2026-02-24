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
import { ProjectManager } from "../projects/manager.js";
import { PipelineManager } from "../orchestration/pipeline.js";
import { syncClaudeAgents, discoverClaudeAgents } from "../agents/claude-discovery.js";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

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
      projectId: a.config.projectId,
      source: a.config.source ?? "config",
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
    projects: ProjectManager.getInstance().getAllProjects(),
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
    projectId: a.config.projectId,
    capabilities: a.config.capabilities,
    status: a.status,
    heartbeat: a.config.heartbeat,
    lastHeartbeat: a.lastHeartbeat,
    lastActivity: a.lastActivity,
    lastError: a.lastError,
    runCount: a.runCount,
    heartbeatCount: a.heartbeatCount,
    createdAt: a.config.createdAt,
    source: a.config.source ?? "config",
    sourceFile: a.config.sourceFile,
  }));
});

register("agents.get", (req) => {
  const { agentId } = req.params as { agentId: string };
  const agent = AgentManager.getInstance().getAgent(agentId);
  if (!agent) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };
  return agent;
});

register("agents.sourceContent", (req) => {
  const { agentId } = req.params as { agentId: string };
  const agent = AgentManager.getInstance().getAgent(agentId);
  if (!agent) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };

  // For claude-sourced agents, try to read the raw .md file
  if (agent.config.source === "claude" && agent.config.sourceFile) {
    try {
      const config = loadConfig();
      const agentsPath = config.claudeAgentsPath ?? join(homedir(), ".claude", "agents");
      const filePath = join(agentsPath, agent.config.sourceFile);
      if (existsSync(filePath)) {
        return {
          content: readFileSync(filePath, "utf-8"),
          sourceFile: agent.config.sourceFile,
          type: "file",
        };
      }
    } catch {
      // Fall through to systemPrompt
    }
  }

  return {
    content: agent.config.systemPrompt ?? "",
    sourceFile: agent.config.sourceFile,
    type: "prompt",
  };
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

// ── Heartbeat History (for Airflow-style grid) ──

register("heartbeat.history", (req) => {
  const { agentId, limit } = (req.params ?? {}) as { agentId?: string; limit?: number };
  const mgr = AgentManager.getInstance();
  // Get recent logs of type "heartbeat" or "task" for the grid view
  const logs = mgr.getLogs(agentId, limit ?? 100);
  return logs.map((l) => ({
    id: l.id,
    agentId: l.agentId,
    type: l.type,
    status: l.error ? "failed" : l.isHeartbeatOk ? "success" : l.type === "heartbeat" ? "warning" : "success",
    startedAt: l.startedAt,
    completedAt: l.completedAt,
    durationMs: l.completedAt - l.startedAt,
    exitCode: l.exitCode,
    isHeartbeatOk: l.isHeartbeatOk,
    error: l.error,
    promptPreview: l.prompt.slice(0, 100),
    responsePreview: l.response.slice(0, 200),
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

// ── Projects ──

register("projects.create", (req) => {
  const { name, description, githubRepo, localPath } = req.params as {
    name: string;
    description?: string;
    githubRepo?: string;
    localPath?: string;
  };
  if (!name?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "name required" };
  return ProjectManager.getInstance().createProject({
    name: name.trim(),
    description,
    githubRepo,
    localPath,
  });
});

register("projects.list", () => {
  return ProjectManager.getInstance().getAllProjects();
});

register("projects.get", (req) => {
  const { projectId } = req.params as { projectId: string };
  const project = ProjectManager.getInstance().getProject(projectId);
  if (!project) throw { code: ErrorCodes.NOT_FOUND, message: "Project not found" };
  return project;
});

register("projects.update", (req) => {
  const { projectId, ...updates } = req.params as { projectId: string } & Record<string, unknown>;
  const project = ProjectManager.getInstance().updateProject(projectId, updates);
  if (!project) throw { code: ErrorCodes.NOT_FOUND, message: "Project not found" };
  return project;
});

register("projects.remove", (req) => {
  const { projectId } = req.params as { projectId: string };
  const removed = ProjectManager.getInstance().removeProject(projectId);
  if (!removed) throw { code: ErrorCodes.NOT_FOUND, message: "Project not found" };
  return { removed: true };
});

register("projects.linkAgent", (req) => {
  const { projectId, agentId } = req.params as { projectId: string; agentId: string };
  const ok = ProjectManager.getInstance().linkAgent(projectId, agentId);
  if (!ok) throw { code: ErrorCodes.BAD_REQUEST, message: "Failed to link agent" };
  return { linked: true };
});

register("projects.unlinkAgent", (req) => {
  const { projectId, agentId } = req.params as { projectId: string; agentId: string };
  const ok = ProjectManager.getInstance().unlinkAgent(projectId, agentId);
  if (!ok) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found in project" };
  return { unlinked: true };
});

register("projects.agents", (req) => {
  const { projectId } = req.params as { projectId: string };
  return ProjectManager.getInstance().getProjectAgents(projectId).map((a) => ({
    id: a.config.id,
    name: a.config.name,
    role: a.config.role,
    model: a.config.model,
    status: a.status,
    source: a.config.source ?? "config",
  }));
});

// ── Claude Agent Discovery ──

register("claude.discover", () => {
  const agents = discoverClaudeAgents();
  return agents.map((a) => ({
    filename: a.filename,
    name: a.name,
    description: a.description.slice(0, 200),
    model: a.model,
  }));
});

register("claude.sync", () => {
  const result = syncClaudeAgents();
  return {
    created: result.created,
    updated: result.updated,
    total: result.discovered.length,
  };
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
