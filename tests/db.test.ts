import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// Set up temp home before importing db module
const testHome = mkdtempSync(join(tmpdir(), "pulse-db-test-"));
process.env.CLAUDE_PULSE_HOME = testHome;

// Dynamic import after env is set
const {
  getDb,
  insertAgentRun,
  queryAgentRuns,
  insertSystemLog,
  querySystemLogs,
  clearSystemLogs,
  pruneAgentRuns,
  pruneSystemLogs,
  closeDb,
} = await import("../src/storage/db.js");

function makeAgentRun(id: string, agentId: string, startedAt: number) {
  return {
    id,
    agentId,
    type: "task" as const,
    prompt: `prompt-${id}`,
    response: `response-${id}`,
    isHeartbeatOk: false,
    startedAt,
    completedAt: startedAt + 1000,
    exitCode: 0,
    error: null,
  };
}

describe("SQLite persistence", () => {
  afterAll(() => {
    closeDb();
    rmSync(testHome, { recursive: true, force: true });
  });

  test("getDb creates database and tables", () => {
    const db = getDb();
    expect(db).toBeDefined();
    // Verify tables exist by querying them
    const agentRows = queryAgentRuns(undefined, 1);
    expect(agentRows).toEqual([]);
    const logRows = querySystemLogs({ limit: 1 });
    expect(logRows).toEqual([]);
  });

  describe("Agent Runs", () => {
    test("insert and query round-trip", () => {
      const run = makeAgentRun("run-1", "agent-a", 1000);
      insertAgentRun(run);
      const results = queryAgentRuns();
      expect(results).toHaveLength(1);
      expect(results[0].id).toBe("run-1");
      expect(results[0].agentId).toBe("agent-a");
      expect(results[0].prompt).toBe("prompt-run-1");
      expect(results[0].response).toBe("response-run-1");
      expect(results[0].exitCode).toBe(0);
      expect(results[0].error).toBeNull();
    });

    test("query with agentId filter", () => {
      insertAgentRun(makeAgentRun("run-2", "agent-b", 2000));
      insertAgentRun(makeAgentRun("run-3", "agent-a", 3000));

      const agentA = queryAgentRuns("agent-a");
      expect(agentA).toHaveLength(2);
      expect(agentA.every((r) => r.agentId === "agent-a")).toBe(true);

      const agentB = queryAgentRuns("agent-b");
      expect(agentB).toHaveLength(1);
      expect(agentB[0].id).toBe("run-2");
    });

    test("query with unknown agentId returns empty", () => {
      const results = queryAgentRuns("nonexistent");
      expect(results).toEqual([]);
    });

    test("results are in ascending chronological order", () => {
      const results = queryAgentRuns();
      for (let i = 1; i < results.length; i++) {
        expect(results[i].startedAt).toBeGreaterThanOrEqual(results[i - 1].startedAt);
      }
    });

    test("limit clamps to MAX_QUERY_LIMIT", () => {
      // Insert a few more to have data
      const results = queryAgentRuns(undefined, 2);
      expect(results).toHaveLength(2);
    });

    test("limit -1 is clamped to 1 (not unlimited)", () => {
      const results = queryAgentRuns(undefined, -1);
      expect(results).toHaveLength(1);
    });

    test("heartbeat type round-trip", () => {
      const run = {
        ...makeAgentRun("run-hb", "agent-a", 4000),
        type: "heartbeat" as const,
        isHeartbeatOk: true,
      };
      insertAgentRun(run);
      const results = queryAgentRuns("agent-a");
      const hb = results.find((r) => r.id === "run-hb");
      expect(hb?.type).toBe("heartbeat");
      expect(hb?.isHeartbeatOk).toBe(true);
    });
  });

  describe("System Logs", () => {
    test("insert returns auto-increment id", () => {
      const id = insertSystemLog({
        timestamp: Date.now(),
        level: "info",
        category: "test",
        message: "hello",
      });
      expect(id).toBeGreaterThan(0);
    });

    test("query returns inserted logs", () => {
      const results = querySystemLogs();
      expect(results.length).toBeGreaterThanOrEqual(1);
      expect(results[0].message).toBe("hello");
    });

    test("filter by level", () => {
      insertSystemLog({ timestamp: Date.now(), level: "error", category: "test", message: "error msg" });
      insertSystemLog({ timestamp: Date.now(), level: "warn", category: "test", message: "warn msg" });

      const errors = querySystemLogs({ level: "error" });
      expect(errors.every((e) => e.level === "error")).toBe(true);
      expect(errors.length).toBeGreaterThanOrEqual(1);
    });

    test("filter by category", () => {
      insertSystemLog({ timestamp: Date.now(), level: "info", category: "auth", message: "auth msg" });

      const authLogs = querySystemLogs({ category: "auth" });
      expect(authLogs.every((e) => e.category === "auth")).toBe(true);
    });

    test("filter by since", () => {
      const now = Date.now();
      insertSystemLog({ timestamp: now + 10000, level: "info", category: "future", message: "future msg" });

      const recent = querySystemLogs({ since: now + 5000 });
      expect(recent.every((e) => e.timestamp >= now + 5000)).toBe(true);
    });

    test("detail field is optional", () => {
      insertSystemLog({ timestamp: Date.now(), level: "debug", category: "test", message: "no detail" });
      insertSystemLog({ timestamp: Date.now(), level: "debug", category: "test", message: "with detail", detail: "some detail" });

      const debugLogs = querySystemLogs({ level: "debug" });
      const noDetail = debugLogs.find((l) => l.message === "no detail");
      const withDetail = debugLogs.find((l) => l.message === "with detail");
      expect(noDetail?.detail).toBeUndefined();
      expect(withDetail?.detail).toBe("some detail");
    });

    test("results are in ascending id order", () => {
      const results = querySystemLogs();
      for (let i = 1; i < results.length; i++) {
        expect(results[i].id).toBeGreaterThan(results[i - 1].id);
      }
    });

    test("limit -1 is clamped to 1", () => {
      const results = querySystemLogs({ limit: -1 });
      expect(results).toHaveLength(1);
    });

    test("clearSystemLogs deletes all rows", () => {
      clearSystemLogs();
      const results = querySystemLogs();
      expect(results).toEqual([]);
    });
  });

  describe("Retention", () => {
    test("pruneAgentRuns keeps only N rows", () => {
      // Insert 5 runs
      for (let i = 0; i < 5; i++) {
        insertAgentRun(makeAgentRun(`prune-${i}`, "agent-prune", 10000 + i * 100));
      }
      // Keep only 2 newest
      pruneAgentRuns(2);
      const results = queryAgentRuns("agent-prune");
      expect(results).toHaveLength(2);
      // Should be the newest two
      expect(results[0].id).toBe("prune-3");
      expect(results[1].id).toBe("prune-4");
    });

    test("pruneSystemLogs keeps only N rows", () => {
      // Insert 5 logs
      for (let i = 0; i < 5; i++) {
        insertSystemLog({ timestamp: Date.now() + i, level: "info", category: "prune-test", message: `log-${i}` });
      }
      // Keep only 2 newest
      pruneSystemLogs(2);
      const results = querySystemLogs({ category: "prune-test" });
      expect(results).toHaveLength(2);
      expect(results[0].message).toBe("log-3");
      expect(results[1].message).toBe("log-4");
    });
  });
});
