import { paths } from "../config/paths.js";
import { join } from "node:path";
import { chmodSync } from "node:fs";
import type { AgentRunLog } from "../agents/types.js";
import type { SystemLogEntry, SystemLogLevel } from "../gateway/system-log.js";

interface SqliteStatement {
  run(...params: (string | number | null | undefined)[]): void;
  all(...params: (string | number | null | undefined)[]): unknown[];
  get(...params: (string | number | null | undefined)[]): unknown;
}

interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  run(sql: string): void;
  close(): void;
}

type SqliteDatabaseConstructor = new (path: string, options?: { create?: boolean }) => SqliteDatabase;

// Dynamic import: bun:sqlite is only available in Bun runtime, not Node.js
let DatabaseClass: SqliteDatabaseConstructor | null = null;
try {
  DatabaseClass = (await import("bun:sqlite")).Database as unknown as SqliteDatabaseConstructor;
} catch {
  // bun:sqlite not available (running under Node.js / vitest)
}

let db: SqliteDatabase | null = null;

export function getDb(): SqliteDatabase {
  if (db) return db;
  if (!DatabaseClass) throw new Error("SQLite not available (bun:sqlite requires Bun runtime)");

  const dbPath = join(paths.home, "pulse.db");
  db = new DatabaseClass(dbPath, { create: true });

  // Restrict DB file permissions (owner read/write only)
  try { chmodSync(dbPath, 0o600); } catch { /* ignore if already restricted */ }

  // WAL mode for better concurrent read/write
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA synchronous = NORMAL");

  createTables(db);

  // Prune old rows on startup to prevent unbounded growth
  try {
    pruneAgentRuns();
    pruneSystemLogs();
  } catch { /* first run, tables may be empty */ }

  return db;
}

const MAX_QUERY_LIMIT = 1000;

function clampLimit(limit: number): number {
  return Math.max(1, Math.min(limit, MAX_QUERY_LIMIT));
}

function createTables(d: SqliteDatabase): void {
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
  let subquery = "SELECT * FROM agent_runs";
  const params: (string | number)[] = [];

  if (agentId) {
    subquery += " WHERE agent_id = ?";
    params.push(agentId);
  }

  subquery += " ORDER BY started_at DESC LIMIT ?";
  params.push(clampLimit(limit));

  const sql = `SELECT * FROM (${subquery}) ORDER BY started_at ASC`;
  const rows = d.prepare(sql).all(...params) as AgentRunRow[];
  return rows.map(rowToAgentRunLog);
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

  let subquery = "SELECT * FROM system_logs";
  if (conditions.length > 0) {
    subquery += " WHERE " + conditions.join(" AND ");
  }
  subquery += " ORDER BY id DESC LIMIT ?";
  params.push(clampLimit(opts?.limit ?? 200));

  const sql = `SELECT * FROM (${subquery}) ORDER BY id ASC`;
  const rows = d.prepare(sql).all(...params) as SystemLogRow[];
  return rows.map(rowToSystemLogEntry);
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

// ── Retention ──

export function pruneAgentRuns(keepRows = 10000): void {
  const d = getDb();
  d.prepare("DELETE FROM agent_runs WHERE id NOT IN (SELECT id FROM agent_runs ORDER BY started_at DESC LIMIT ?)").run(keepRows);
}

export function pruneSystemLogs(keepRows = 5000): void {
  const d = getDb();
  d.prepare("DELETE FROM system_logs WHERE id NOT IN (SELECT id FROM system_logs ORDER BY id DESC LIMIT ?)").run(keepRows);
}

export function clearSystemLogs(): void {
  const d = getDb();
  d.run("DELETE FROM system_logs");
}

// ── Cleanup ──

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
