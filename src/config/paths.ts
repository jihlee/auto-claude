import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync } from "node:fs";

const HOME_DIR = process.env.CLAUDE_PULSE_HOME ?? join(homedir(), ".claude-pulse");

export const paths = {
  home: HOME_DIR,
  config: join(HOME_DIR, "config.json"),
  agents: join(HOME_DIR, "agents"),
  sessions: join(HOME_DIR, "sessions"),
  logs: join(HOME_DIR, "logs"),
  agentDir: (agentId: string) => join(HOME_DIR, "agents", agentId),
  agentWorkspace: (agentId: string) =>
    join(HOME_DIR, "agents", agentId, "workspace"),
  agentHeartbeat: (agentId: string) =>
    join(HOME_DIR, "agents", agentId, "workspace", "HEARTBEAT.md"),
  agentSessions: (agentId: string) =>
    join(HOME_DIR, "agents", agentId, "sessions"),
  sessionFile: (agentId: string, sessionId: string) =>
    join(HOME_DIR, "agents", agentId, "sessions", `${sessionId}.json`),
};

export function ensureDirectories(): void {
  const dirs = [
    paths.home,
    paths.agents,
    paths.sessions,
    paths.logs,
  ];
  for (const dir of dirs) {
    mkdirSync(dir, { recursive: true });
  }
}
