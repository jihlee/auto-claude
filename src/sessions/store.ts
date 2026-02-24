import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { paths } from "../config/paths.js";

export interface SessionEntry {
  sessionId: string;
  agentId: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

const sessionsCache = new Map<string, SessionEntry>();

function loadSessions(): void {
  const dir = paths.sessions;
  mkdirSync(dir, { recursive: true });
  const filePath = `${dir}/sessions.json`;
  if (!existsSync(filePath)) return;

  try {
    const data = JSON.parse(readFileSync(filePath, "utf-8"));
    for (const entry of data) {
      sessionsCache.set(entry.sessionId, entry);
    }
  } catch {
    // Ignore parse errors
  }
}

function saveSessions(): void {
  const dir = paths.sessions;
  mkdirSync(dir, { recursive: true });
  const filePath = `${dir}/sessions.json`;
  const data = Array.from(sessionsCache.values());
  writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
}

export function getSession(sessionId: string): SessionEntry | null {
  if (sessionsCache.size === 0) loadSessions();
  return sessionsCache.get(sessionId) ?? null;
}

export function upsertSession(entry: SessionEntry): void {
  sessionsCache.set(entry.sessionId, entry);
  saveSessions();
}

export function listSessions(agentId?: string): SessionEntry[] {
  if (sessionsCache.size === 0) loadSessions();
  let entries = Array.from(sessionsCache.values());
  if (agentId) {
    entries = entries.filter((e) => e.agentId === agentId);
  }
  return entries.sort((a, b) => b.updatedAt - a.updatedAt);
}
