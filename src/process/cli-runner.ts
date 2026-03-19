import { ProcessSupervisor } from "./supervisor.js";
import type { RunRecord } from "./types.js";
import type { AgentConfig } from "../config/schema.js";
import { paths } from "../config/paths.js";
import { ProjectManager } from "../projects/manager.js";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Resolve the full path to the `claude` CLI binary.
 * Checks common install locations if `which` fails (e.g. in systemd services with limited PATH).
 */
function resolveClaudePath(): string {
  try {
    return execFileSync("which", ["claude"], { encoding: "utf-8" }).trim();
  } catch {
    // which failed, check common locations
  }

  const candidates = [
    join(homedir(), ".local", "bin", "claude"),
    join(homedir(), ".bun", "bin", "claude"),
    "/usr/local/bin/claude",
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  return "claude";
}

const CLAUDE_BIN = resolveClaudePath();

export interface CliRunOptions {
  agent: AgentConfig;
  prompt: string;
  sessionId?: string;
  persistSession?: boolean;
  appendSystemPrompt?: string;
  onOutput?: (chunk: string) => void;
  onError?: (chunk: string) => void;
}

export interface CliRunResult {
  record: RunRecord;
  response: string;
  isHeartbeatOk: boolean;
  parsedJson: unknown | null;
}

const runQueues = new Map<string, Promise<unknown>>();

function enqueueCliRun<T>(agentId: string, fn: () => Promise<T>): Promise<T> {
  const prev = runQueues.get(agentId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  runQueues.set(agentId, next);
  return next;
}

export async function runClaudeCodeCli(opts: CliRunOptions): Promise<CliRunResult> {
  return enqueueCliRun(opts.agent.id, () => doRunClaudeCode(opts));
}

async function doRunClaudeCode(opts: CliRunOptions): Promise<CliRunResult> {
  const { agent, prompt, sessionId } = opts;
  const supervisor = ProcessSupervisor.getInstance();

  // Resolve working directory: prefer project path (for MCP/settings access), fall back to agent workspace
  let cwd = agent.workspace ?? paths.agentWorkspace(agent.id);
  if (agent.projectId) {
    try {
      const project = ProjectManager.getInstance().getProject(agent.projectId);
      if (project?.localPath && existsSync(project.localPath)) {
        cwd = project.localPath;
      }
    } catch {
      // ProjectManager not ready yet, use default
    }
  }
  mkdirSync(cwd, { recursive: true });

  // Build args — always skip permissions since we run headless as a daemon
  // Use text output format so we get streaming/partial output even if process is killed
  // Skip skills and session persistence for fast headless startup
  const args: string[] = [
    "-p",
    prompt,
    "--output-format",
    "text",
    "--dangerously-skip-permissions",
    "--disable-slash-commands",
  ];

  if (!opts.persistSession) {
    args.push("--no-session-persistence");
  }

  if (agent.model) {
    args.push("--model", agent.model);
  }

  if (sessionId) {
    args.push("--session-id", sessionId);
  }

  if (opts.appendSystemPrompt || agent.systemPrompt) {
    const sysPrompt = [opts.appendSystemPrompt, agent.systemPrompt]
      .filter(Boolean)
      .join("\n\n");
    args.push("--append-system-prompt", sysPrompt);
  }

  // Add any custom args from config
  args.push(...agent.claudeArgs);

  const record = await supervisor.spawn({
    agentId: agent.id,
    command: CLAUDE_BIN,
    args,
    cwd,
    timeoutMs: agent.timeoutMs,
    onStdout: opts.onOutput,
    onStderr: opts.onError,
  });

  // Parse response — text format gives plain text output directly
  const response = record.stdout.trim();
  let parsedJson: unknown = null;

  const isHeartbeatOk = response.trim().toUpperCase().includes("HEARTBEAT_OK");

  return { record, response, isHeartbeatOk, parsedJson };
}

export function readHeartbeatMd(agentId: string): string {
  const heartbeatPath = paths.agentHeartbeat(agentId);
  if (!existsSync(heartbeatPath)) return "";
  return readFileSync(heartbeatPath, "utf-8").trim();
}
