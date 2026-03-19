import { insertSystemLog, querySystemLogs, clearSystemLogs } from "../storage/db.js";

export type SystemLogLevel = "info" | "warn" | "error" | "debug";

export interface SystemLogEntry {
  id: number;
  timestamp: number;
  level: SystemLogLevel;
  category: string;
  message: string;
  detail?: string;
}

const MAX_ENTRIES = 500;

class SystemLogStore {
  private static instance: SystemLogStore;
  private entries: SystemLogEntry[] = [];
  private seq = 0;

  static getInstance(): SystemLogStore {
    if (!SystemLogStore.instance) {
      SystemLogStore.instance = new SystemLogStore();
    }
    return SystemLogStore.instance;
  }

  log(level: SystemLogLevel, category: string, message: string, detail?: string): SystemLogEntry {
    const entry: SystemLogEntry = {
      id: ++this.seq,
      timestamp: Date.now(),
      level,
      category,
      message,
      detail,
    };
    this.entries.push(entry);
    while (this.entries.length > MAX_ENTRIES) {
      this.entries.shift();
    }
    try {
      entry.id = insertSystemLog(entry);
    } catch (err) {
      // DB not available yet (early startup) — keep in-memory only
      if (this.seq <= 3) {
        console.error("[syslog] DB write failed:", err instanceof Error ? err.message : err);
      }
    }
    return entry;
  }

  info(category: string, message: string, detail?: string): SystemLogEntry {
    return this.log("info", category, message, detail);
  }

  warn(category: string, message: string, detail?: string): SystemLogEntry {
    return this.log("warn", category, message, detail);
  }

  error(category: string, message: string, detail?: string): SystemLogEntry {
    return this.log("error", category, message, detail);
  }

  debug(category: string, message: string, detail?: string): SystemLogEntry {
    return this.log("debug", category, message, detail);
  }

  getEntries(opts?: { level?: SystemLogLevel; category?: string; limit?: number; since?: number }): SystemLogEntry[] {
    try {
      return querySystemLogs(opts);
    } catch {
      // Fallback to in-memory if DB fails
      let result = this.entries;
      if (opts?.since) {
        result = result.filter((e) => e.timestamp >= opts.since!);
      }
      if (opts?.level) {
        result = result.filter((e) => e.level === opts.level);
      }
      if (opts?.category) {
        result = result.filter((e) => e.category === opts.category);
      }
      if (opts?.limit) {
        result = result.slice(-opts.limit);
      }
      return result;
    }
  }

  clear(): void {
    this.entries = [];
    try { clearSystemLogs(); } catch { /* DB not available */ }
  }
}

export const syslog = SystemLogStore.getInstance();
