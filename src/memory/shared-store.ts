import { EventEmitter } from "node:events";

export interface MemoryEntry {
  key: string;
  value: unknown;
  setBy: string; // agentId or "system"
  updatedAt: number;
  version: number;
}

export interface MemoryEvent {
  type: "memory:set" | "memory:delete";
  key: string;
  setBy: string;
  timestamp: number;
}

/**
 * Shared key-value memory store accessible by all agents.
 * Agents can read/write shared state for coordination.
 */
export class SharedMemory extends EventEmitter {
  private store = new Map<string, MemoryEntry>();
  private static instance: SharedMemory | null = null;

  static getInstance(): SharedMemory {
    if (!SharedMemory.instance) {
      SharedMemory.instance = new SharedMemory();
    }
    return SharedMemory.instance;
  }

  set(key: string, value: unknown, setBy: string): MemoryEntry {
    const existing = this.store.get(key);
    const entry: MemoryEntry = {
      key,
      value,
      setBy,
      updatedAt: Date.now(),
      version: (existing?.version ?? 0) + 1,
    };
    this.store.set(key, entry);

    this.emit("memory-event", {
      type: "memory:set",
      key,
      setBy,
      timestamp: Date.now(),
    } satisfies MemoryEvent);

    return entry;
  }

  get(key: string): unknown | undefined {
    return this.store.get(key)?.value;
  }

  getEntry(key: string): MemoryEntry | undefined {
    return this.store.get(key);
  }

  delete(key: string, deletedBy: string): boolean {
    const existed = this.store.delete(key);
    if (existed) {
      this.emit("memory-event", {
        type: "memory:delete",
        key,
        setBy: deletedBy,
        timestamp: Date.now(),
      } satisfies MemoryEvent);
    }
    return existed;
  }

  list(): MemoryEntry[] {
    return Array.from(this.store.values());
  }

  search(prefix: string): MemoryEntry[] {
    return this.list().filter((e) => e.key.startsWith(prefix));
  }

  /**
   * Build a summary of shared memory for injection into agent prompts.
   */
  buildContextSummary(maxEntries = 20): string {
    const entries = this.list().slice(-maxEntries);
    if (entries.length === 0) return "";

    const lines = ["## Shared Memory", ""];
    for (const e of entries) {
      const val =
        typeof e.value === "string"
          ? e.value.slice(0, 200)
          : JSON.stringify(e.value).slice(0, 200);
      lines.push(`- **${e.key}**: ${val} _(by ${e.setBy})_`);
    }
    return lines.join("\n");
  }

  clear(): void {
    this.store.clear();
  }
}
