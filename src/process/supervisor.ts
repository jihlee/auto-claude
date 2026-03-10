import { spawn, type ChildProcess } from "node:child_process";
import { nanoid } from "nanoid";
import { openSync, readFileSync, closeSync, unlinkSync } from "node:fs";
import treeKill from "tree-kill";
import type { RunRecord, SpawnOptions, ProcessState } from "./types.js";

interface ManagedProcess {
  record: RunRecord;
  process: ChildProcess;
  timer: ReturnType<typeof setTimeout> | null;
  stdoutFd: number;
  stderrFd: number;
  stdoutFile: string;
  stderrFile: string;
}

export class ProcessSupervisor {
  private processes = new Map<string, ManagedProcess>();
  private static instance: ProcessSupervisor | null = null;

  static getInstance(): ProcessSupervisor {
    if (!ProcessSupervisor.instance) {
      ProcessSupervisor.instance = new ProcessSupervisor();
    }
    return ProcessSupervisor.instance;
  }

  async spawn(opts: SpawnOptions): Promise<RunRecord> {
    const id = nanoid(12);
    const record: RunRecord = {
      id,
      agentId: opts.agentId,
      pid: null,
      state: "starting",
      command: opts.command,
      args: opts.args,
      startedAt: Date.now(),
      exitedAt: null,
      exitCode: null,
      stdout: "",
      stderr: "",
      error: null,
    };

    return new Promise((resolve, reject) => {
      try {
        // Use file-based stdout/stderr capture (bun pipe issues with some CLIs)
        const stdoutFile = `/tmp/claude-pulse-${id}-stdout.log`;
        const stderrFile = `/tmp/claude-pulse-${id}-stderr.log`;
        const stdoutFd = openSync(stdoutFile, "w");
        const stderrFd = openSync(stderrFile, "w");

        // stdin MUST be "ignore" — claude CLI blocks on pipe stdin even in -p mode
        const proc = spawn(opts.command, opts.args, {
          cwd: opts.cwd,
          stdio: ["ignore", stdoutFd, stderrFd],
          env: (() => { const e = { ...process.env, ...opts.env }; delete e.CLAUDECODE; return e; })(),
          shell: false,
        });

        record.pid = proc.pid ?? null;
        record.state = "running";
        console.log(`[supervisor] Spawned ${opts.command} (pid=${proc.pid}, agent=${opts.agentId}, id=${id})`);

        const managed: ManagedProcess = {
          record,
          process: proc,
          timer: null,
          stdoutFd,
          stderrFd,
          stdoutFile,
          stderrFile,
        };

        this.processes.set(id, managed);

        if (opts.timeoutMs && opts.timeoutMs > 0) {
          managed.timer = setTimeout(() => {
            record.error = `Timeout after ${opts.timeoutMs}ms`;
            this.kill(id);
          }, opts.timeoutMs);
        }

        proc.on("error", (err) => {
          record.error = err.message;
          record.state = "exited";
          record.exitedAt = Date.now();
          this.cleanup(id);
          reject(err);
        });

        proc.on("close", (code) => {
          record.exitCode = code;
          record.state = "exited";
          record.exitedAt = Date.now();

          // Read output from temp files
          try {
            closeSync(stdoutFd);
            closeSync(stderrFd);
            record.stdout = readFileSync(stdoutFile, "utf-8");
            record.stderr = readFileSync(stderrFile, "utf-8");
          } catch {
            // Files may already be closed/deleted
          }

          // Clean up temp files
          try { unlinkSync(stdoutFile); } catch {}
          try { unlinkSync(stderrFile); } catch {}

          const durationMs = record.exitedAt - record.startedAt;
          console.log(`[supervisor] Process ${id} exited (code=${code}, ${durationMs}ms, stdout=${record.stdout.length}b)`);

          this.cleanup(id);
          opts.onExit?.(record);
          resolve(record);
        });
      } catch (err) {
        record.error = err instanceof Error ? err.message : String(err);
        record.state = "exited";
        record.exitedAt = Date.now();
        reject(err);
      }
    });
  }

  kill(id: string): void {
    const managed = this.processes.get(id);
    if (!managed) return;

    managed.record.state = "exiting";
    const pid = managed.process.pid;
    if (pid) {
      treeKill(pid, "SIGTERM", (err) => {
        if (err) {
          treeKill(pid, "SIGKILL");
        }
      });
    }
  }

  killByAgent(agentId: string): void {
    for (const [id, managed] of this.processes) {
      if (managed.record.agentId === agentId) {
        this.kill(id);
      }
    }
  }

  getRunning(): RunRecord[] {
    return Array.from(this.processes.values()).map((m) => m.record);
  }

  getRunningForAgent(agentId: string): RunRecord[] {
    return this.getRunning().filter((r) => r.agentId === agentId);
  }

  async killAll(): Promise<void> {
    for (const [id] of this.processes) {
      this.kill(id);
    }
    // Wait for all to exit
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  private cleanup(id: string): void {
    const managed = this.processes.get(id);
    if (managed?.timer) {
      clearTimeout(managed.timer);
    }
    this.processes.delete(id);
  }
}
