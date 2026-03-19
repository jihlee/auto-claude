import { nanoid } from "nanoid";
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
import { RemoteSessionManager } from "../remote-sessions/manager.js";
import { syncClaudeAgents, discoverClaudeAgents } from "../agents/claude-discovery.js";
import { scanDirectory, discoverClaudeProjects } from "../projects/discovery.js";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { syslog, type SystemLogLevel } from "./system-log.js";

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
      activeCronJobId: a.activeCronJobId,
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
    activeCronJobId: a.activeCronJobId,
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

register("agents.run", (req) => {
  const { agentId, prompt } = req.params as { agentId: string; prompt: string };
  if (!prompt?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "Prompt is required" };
  const agent = AgentManager.getInstance().getAgent(agentId);
  if (!agent) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };
  if (agent.status === "running" || agent.status === "heartbeat") {
    throw { code: ErrorCodes.BAD_REQUEST, message: "Agent is already running" };
  }
  // Fire-and-forget: run in background, progress streamed via events
  AgentManager.getInstance().runTask(agentId, prompt).catch((err) => {
    syslog.error("handler", `agents.run background error: ${agentId}`, err instanceof Error ? err.message : String(err));
  });
  return { started: true, agentId };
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

// ── Cron Jobs ──

register("agents.cronJobs.list", (req) => {
  const { agentId } = req.params as { agentId: string };
  const agent = AgentManager.getInstance().getAgent(agentId);
  if (!agent) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };
  return agent.config.cronJobs ?? [];
});

register("agents.cronJobs.create", (req) => {
  const { agentId, name, intervalMinutes, taskMd } = req.params as {
    agentId: string; name: string; intervalMinutes?: number; taskMd?: string;
  };
  if (!name?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "name is required" };

  const agent = AgentManager.getInstance().getAgent(agentId);
  if (!agent) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };

  const cronJob = {
    id: nanoid(8),
    name: name.trim(),
    enabled: true,
    intervalMinutes: intervalMinutes ?? 30,
    taskMd: taskMd ?? "",
    createdAt: new Date().toISOString(),
  };

  const cronJobs = [...(agent.config.cronJobs ?? []), cronJob];
  AgentManager.getInstance().updateAgentConfig(agentId, { cronJobs });

  // Re-schedule
  HeartbeatRunner.getInstance().scheduleAgentCronJobs(agentId);

  return cronJob;
});

register("agents.cronJobs.update", (req) => {
  const { agentId, cronJobId, ...updates } = req.params as {
    agentId: string; cronJobId: string; name?: string; enabled?: boolean;
    intervalMinutes?: number; taskMd?: string; activeHours?: { start: number; end: number };
  };

  const agent = AgentManager.getInstance().getAgent(agentId);
  if (!agent) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };

  const cronJobs = (agent.config.cronJobs ?? []).map((cj) => {
    if (cj.id !== cronJobId) return cj;
    return { ...cj, ...updates };
  });

  const found = cronJobs.some((cj) => cj.id === cronJobId);
  if (!found) throw { code: ErrorCodes.NOT_FOUND, message: "Cron job not found" };

  AgentManager.getInstance().updateAgentConfig(agentId, { cronJobs });
  HeartbeatRunner.getInstance().scheduleAgentCronJobs(agentId);

  return { updated: true };
});

register("agents.cronJobs.remove", (req) => {
  const { agentId, cronJobId } = req.params as { agentId: string; cronJobId: string };

  const agent = AgentManager.getInstance().getAgent(agentId);
  if (!agent) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };

  const cronJobs = (agent.config.cronJobs ?? []).filter((cj) => cj.id !== cronJobId);
  AgentManager.getInstance().updateAgentConfig(agentId, { cronJobs });
  HeartbeatRunner.getInstance().scheduleAgentCronJobs(agentId);

  return { removed: true };
});

register("agents.cronJobs.trigger", async (req) => {
  const { agentId, cronJobId } = req.params as { agentId: string; cronJobId: string };

  const agent = AgentManager.getInstance().getAgent(agentId);
  if (!agent) throw { code: ErrorCodes.NOT_FOUND, message: "Agent not found" };

  const cronJob = (agent.config.cronJobs ?? []).find((cj) => cj.id === cronJobId);
  if (!cronJob) throw { code: ErrorCodes.NOT_FOUND, message: "Cron job not found" };

  // Fire-and-forget: run in background, progress streamed via events
  AgentManager.getInstance().runCronJob(agentId, cronJobId).catch((err) => {
    syslog.error("handler", `cronJob.trigger background error: ${agentId}/${cronJobId}`, err instanceof Error ? err.message : String(err));
  });
  return { started: true, agentId, cronJobId };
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

// ── Project Discovery ──

register("projects.scan", (req) => {
  const { dir } = req.params as { dir: string };
  if (!dir?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "dir is required" };
  return scanDirectory(dir);
});

register("projects.scanClaude", () => {
  return discoverClaudeProjects();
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

// ── Remote Sessions ──

register("remote-sessions.list", () => {
  return RemoteSessionManager.getInstance().getAllSessions();
});

register("remote-sessions.create", async (req) => {
  const { projectId, skipPermissions } = req.params as { projectId: string; skipPermissions?: boolean };
  if (!projectId?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "projectId is required" };

  // Resolve project info
  const project = ProjectManager.getInstance().getProject(projectId);
  if (!project) throw { code: ErrorCodes.NOT_FOUND, message: "Project not found" };
  if (!project.localPath) throw { code: ErrorCodes.BAD_REQUEST, message: "Project has no localPath configured" };

  const session = await RemoteSessionManager.getInstance().createSession({
    projectId: project.id,
    projectDir: project.localPath,
    name: project.name,
    skipPermissions: skipPermissions ?? false,
  });
  return session;
});

register("remote-sessions.close", (req) => {
  const { sessionId } = req.params as { sessionId: string };
  if (!sessionId?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "sessionId is required" };
  const ok = RemoteSessionManager.getInstance().closeSession(sessionId);
  if (!ok) throw { code: ErrorCodes.NOT_FOUND, message: "Session not found" };
  return { closed: true };
});

register("remote-sessions.dismiss", (req) => {
  const { sessionId } = req.params as { sessionId: string };
  if (!sessionId?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "sessionId is required" };
  const ok = RemoteSessionManager.getInstance().dismissSession(sessionId);
  if (!ok) throw { code: ErrorCodes.NOT_FOUND, message: "Session not found or not terminated" };
  return { dismissed: true };
});

register("remote-sessions.rename", (req) => {
  const { sessionId, name } = req.params as { sessionId: string; name: string };
  if (!sessionId?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "sessionId is required" };
  if (!name?.trim()) throw { code: ErrorCodes.BAD_REQUEST, message: "name is required" };
  const ok = RemoteSessionManager.getInstance().renameSession(sessionId, name.trim());
  if (!ok) throw { code: ErrorCodes.NOT_FOUND, message: "Session not found" };
  return { renamed: true };
});

// ── System Logs ──

register("system-logs.list", (req) => {
  const { level, category, limit, since } = (req.params ?? {}) as {
    level?: SystemLogLevel;
    category?: string;
    limit?: number;
    since?: number;
  };
  return syslog.getEntries({ level, category, limit: limit ?? 200, since });
});

register("system-logs.clear", () => {
  syslog.clear();
  syslog.info("system", "System logs cleared by admin");
  return { cleared: true };
});

// ── Discord ──

let discordBotGetter: (() => import("../discord/bot.js").DiscordBot | null) | null = null;

export function setDiscordBotGetter(getter: () => import("../discord/bot.js").DiscordBot | null): void {
  discordBotGetter = getter;
}

register("discord.status", () => {
  const bot = discordBotGetter?.();
  if (!bot) return { connected: false, guilds: 0, channelBindings: 0 };
  return bot.getStatus();
});

register("discord.config", () => {
  const config = loadConfig();
  return config.discord ?? { enabled: false };
});

register("discord.config.update", (req) => {
  const updates = req.params as Record<string, unknown>;
  const config = loadConfig();
  const current = config.discord ?? {};
  const merged = { ...current, ...updates };
  saveConfig({ ...config, discord: merged });
  // Update running bot config if available
  const bot = discordBotGetter?.();
  if (bot) {
    const fresh = loadConfig();
    bot.updateConfig(fresh.discord);
  }
  return { saved: true };
});

register("discord.bind", (req) => {
  const { channelId, agentId, channelName } = req.params as {
    channelId: string; agentId: string; channelName?: string;
  };
  if (!channelId || !agentId) throw { code: ErrorCodes.BAD_REQUEST, message: "channelId and agentId required" };

  const config = loadConfig();
  const discord = config.discord ?? { enabled: false, channelBindings: [] };
  const bindings = (discord.channelBindings ?? []).filter(
    (b: { channelId: string }) => b.channelId !== channelId
  );
  bindings.push({ channelId, agentId, channelName });
  saveConfig({ ...config, discord: { ...discord, channelBindings: bindings } });

  const bot = discordBotGetter?.();
  if (bot) {
    const fresh = loadConfig();
    bot.updateConfig(fresh.discord);
  }
  return { bound: true, channelId, agentId };
});

register("discord.unbind", (req) => {
  const { channelId } = req.params as { channelId: string };
  if (!channelId) throw { code: ErrorCodes.BAD_REQUEST, message: "channelId required" };

  const config = loadConfig();
  const discord = config.discord ?? { enabled: false, channelBindings: [] };
  const bindings = (discord.channelBindings ?? []).filter(
    (b: { channelId: string }) => b.channelId !== channelId
  );
  saveConfig({ ...config, discord: { ...discord, channelBindings: bindings } });

  const bot = discordBotGetter?.();
  if (bot) {
    const fresh = loadConfig();
    bot.updateConfig(fresh.discord);
  }
  return { unbound: true, channelId };
});

// ── Methods List ──

register("methods", () => {
  return getMethodList();
});
