import { ProcessSupervisor } from "./supervisor.js";
import type { RunRecord } from "./types.js";
import type { AgentConfig } from "../config/schema.js";
import { paths } from "../config/paths.js";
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

  // Ensure workspace exists
  const workspace = agent.workspace ?? paths.agentWorkspace(agent.id);
  mkdirSync(workspace, { recursive: true });

  // Build args
  const args: string[] = [
    "-p",
    prompt,
    "--output-format",
    "json",
  ];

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
    cwd: workspace,
    timeoutMs: agent.timeoutMs,
    onStdout: opts.onOutput,
    onStderr: opts.onError,
  });

  // Parse response
  let response = "";
  let parsedJson: unknown = null;

  try {
    const trimmed = record.stdout.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      parsedJson = JSON.parse(trimmed);
      // Claude Code JSON output has a "result" field
      if (parsedJson && typeof parsedJson === "object" && "result" in parsedJson) {
        response = String((parsedJson as Record<string, unknown>).result);
      } else {
        response = trimmed;
      }
    } else {
      response = trimmed;
    }
  } catch {
    response = record.stdout.trim();
  }

  const isHeartbeatOk = response.trim().toUpperCase().includes("HEARTBEAT_OK");

  return { record, response, isHeartbeatOk, parsedJson };
}

export function readHeartbeatMd(agentId: string): string {
  const heartbeatPath = paths.agentHeartbeat(agentId);
  if (!existsSync(heartbeatPath)) return "";
  return readFileSync(heartbeatPath, "utf-8").trim();
}
