import { paths } from "../config/paths.js";
import { join } from "node:path";
import type { AgentRunLog } from "../agents/types.js";
import type { SystemLogEntry, SystemLogLevel } from "../gateway/system-log.js";

// Dynamic import: bun:sqlite is only available in Bun runtime, not Node.js
let DatabaseClass: any = null;
try {
  DatabaseClass = (await import("bun:sqlite")).Database;
} catch {
  // bun:sqlite not available (running under Node.js / vitest)
}

let db: any = null;

export function getDb(): any {
  if (db) return db;
  if (!DatabaseClass) throw new Error("SQLite not available (bun:sqlite requires Bun runtime)");

  const dbPath = join(paths.home, "pulse.db");
  db = new DatabaseClass(dbPath, { create: true });

  // WAL mode for better concurrent read/write
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA synchronous = NORMAL");

  createTables(db);
  return db;
}

function createTables(d: any): void {
  d.run(`
    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      type TEXT NOT NULL,
      prompt TEXT NOT NULL,
      response TEXT NOT NULL,
      is_heartbeat_ok INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL,
      completed_at INTEGER NOT NULL,
      exit_code INTEGER,
      error TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch('now') * 1000)
    )
  `);

  d.run("CREATE INDEX IF NOT EXISTS idx_agent_runs_agent_id ON agent_runs(agent_id)");
  d.run("CREATE INDEX IF NOT EXISTS idx_agent_runs_started_at ON agent_runs(started_at)");

  d.run(`
    CREATE TABLE IF NOT EXISTS system_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      level TEXT NOT NULL,
      category TEXT NOT NULL,
      message TEXT NOT NULL,
      detail TEXT
    )
  `);

  d.run("CREATE INDEX IF NOT EXISTS idx_system_logs_timestamp ON system_logs(timestamp)");
  d.run("CREATE INDEX IF NOT EXISTS idx_system_logs_level ON system_logs(level)");
  d.run("CREATE INDEX IF NOT EXISTS idx_system_logs_category ON system_logs(category)");
}

// ── Agent Run Log persistence ──

export function insertAgentRun(log: AgentRunLog): void {
  const stmt = getDb().prepare(
    `INSERT INTO agent_runs (id, agent_id, type, prompt, response, is_heartbeat_ok, started_at, completed_at, exit_code, error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run(
    log.id,
    log.agentId,
    log.type,
    log.prompt,
    log.response,
    log.isHeartbeatOk ? 1 : 0,
    log.startedAt,
    log.completedAt,
    log.exitCode,
    log.error,
  );
}

export function queryAgentRuns(agentId?: string, limit = 50): AgentRunLog[] {
  const d = getDb();
  let sql = "SELECT * FROM agent_runs";
  const params: (string | number)[] = [];

  if (agentId) {
    sql += " WHERE agent_id = ?";
    params.push(agentId);
  }

  sql += " ORDER BY started_at DESC LIMIT ?";
  params.push(limit);

  const rows = d.prepare(sql).all(...params) as AgentRunRow[];
  return rows.reverse().map(rowToAgentRunLog);
}

interface AgentRunRow {
  id: string;
  agent_id: string;
  type: string;
  prompt: string;
  response: string;
  is_heartbeat_ok: number;
  started_at: number;
  completed_at: number;
  exit_code: number | null;
  error: string | null;
}

function rowToAgentRunLog(row: AgentRunRow): AgentRunLog {
  return {
    id: row.id,
    agentId: row.agent_id,
    type: row.type as "task" | "heartbeat",
    prompt: row.prompt,
    response: row.response,
    isHeartbeatOk: row.is_heartbeat_ok === 1,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    exitCode: row.exit_code,
    error: row.error,
  };
}

// ── System Log persistence ──

export function insertSystemLog(entry: Omit<SystemLogEntry, "id">): number {
  const d = getDb();
  const stmt = d.prepare(
    `INSERT INTO system_logs (timestamp, level, category, message, detail)
     VALUES (?, ?, ?, ?, ?)`
  );
  stmt.run(
    entry.timestamp,
    entry.level,
    entry.category,
    entry.message,
    entry.detail ?? null,
  );
  // Get last inserted rowid
  const row = d.prepare("SELECT last_insert_rowid() as id").get() as { id: number };
  return row.id;
}

export function querySystemLogs(opts?: {
  level?: SystemLogLevel;
  category?: string;
  limit?: number;
  since?: number;
}): SystemLogEntry[] {
  const d = getDb();
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (opts?.since) {
    conditions.push("timestamp >= ?");
    params.push(opts.since);
  }
  if (opts?.level) {
    conditions.push("level = ?");
    params.push(opts.level);
  }
  if (opts?.category) {
    conditions.push("category = ?");
    params.push(opts.category);
  }

  let sql = "SELECT * FROM system_logs";
  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }
  sql += " ORDER BY id DESC LIMIT ?";
  params.push(opts?.limit ?? 200);

  const rows = d.prepare(sql).all(...params) as SystemLogRow[];
  return rows.reverse().map(rowToSystemLogEntry);
}

interface SystemLogRow {
  id: number;
  timestamp: number;
  level: string;
  category: string;
  message: string;
  detail: string | null;
}

function rowToSystemLogEntry(row: SystemLogRow): SystemLogEntry {
  return {
    id: row.id,
    timestamp: row.timestamp,
    level: row.level as SystemLogLevel,
    category: row.category,
    message: row.message,
    detail: row.detail ?? undefined,
  };
}

// ── Cleanup ──

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
