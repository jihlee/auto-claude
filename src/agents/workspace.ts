import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { paths } from "../config/paths.js";
import type { AgentConfig } from "../config/schema.js";

const DEFAULT_HEARTBEAT_MD = `# Heartbeat Tasks

<!--
  Add tasks here that the agent should check periodically.
  The agent reads this file on every heartbeat cycle.
  If nothing needs attention, the agent replies HEARTBEAT_OK.

  Example:
  - Check if there are any failed tests in the project
  - Remind me about the meeting at 3pm
  - Monitor the build status
-->
`;

const DEFAULT_SYSTEM_PROMPT = `You are a helpful assistant managed by Claude Pulse.
You run periodically via heartbeat to check on tasks and report status.
Always be concise in your responses.
`;

export function initAgentWorkspace(agent: AgentConfig): void {
  const dir = agent.workspace ?? paths.agentWorkspace(agent.id);
  const sessionDir = paths.agentSessions(agent.id);

  mkdirSync(dir, { recursive: true });
  mkdirSync(sessionDir, { recursive: true });

  // Create default HEARTBEAT.md if not exists
  const heartbeatPath = paths.agentHeartbeat(agent.id);
  if (!existsSync(heartbeatPath)) {
    writeFileSync(heartbeatPath, DEFAULT_HEARTBEAT_MD, "utf-8");
  }

  // Create IDENTITY.md
  const identityPath = join(dir, "IDENTITY.md");
  if (!existsSync(identityPath)) {
    writeFileSync(
      identityPath,
      `# Agent: ${agent.name}\n\nID: ${agent.id}\nModel: ${agent.model}\n`,
      "utf-8"
    );
  }
}

function safeResolvePath(baseDir: string, filename: string): string {
  const resolved = resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + sep) && resolved !== baseDir) {
    throw new Error("Path traversal detected");
  }
  return resolved;
}

export function readWorkspaceFile(agentId: string, filename: string): string | null {
  const dir = resolve(paths.agentWorkspace(agentId));
  const filePath = safeResolvePath(dir, filename);
  if (!existsSync(filePath)) return null;
  return readFileSync(filePath, "utf-8");
}

export function writeWorkspaceFile(agentId: string, filename: string, content: string): void {
  const dir = resolve(paths.agentWorkspace(agentId));
  const filePath = safeResolvePath(dir, filename);
  mkdirSync(dir, { recursive: true });
  writeFileSync(filePath, content, "utf-8");
}
