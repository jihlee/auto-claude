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
    if (this.entries.length > MAX_ENTRIES) {
      this.entries = this.entries.slice(-MAX_ENTRIES);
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

  clear(): void {
    this.entries = [];
  }
}

export const syslog = SystemLogStore.getInstance();
