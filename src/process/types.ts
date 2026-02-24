export type ProcessState = "starting" | "running" | "exiting" | "exited";

export interface RunRecord {
  id: string;
  agentId: string;
  pid: number | null;
  state: ProcessState;
  command: string;
  args: string[];
  startedAt: number;
  exitedAt: number | null;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  error: string | null;
}

export interface SpawnOptions {
  agentId: string;
  command: string;
  args: string[];
  cwd?: string;
  timeoutMs?: number;
  onStdout?: (data: string) => void;
  onStderr?: (data: string) => void;
  onExit?: (record: RunRecord) => void;
  env?: Record<string, string>;
}
