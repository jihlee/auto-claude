import type { AgentConfig } from "../config/schema.js";

export type AgentStatus = "idle" | "running" | "heartbeat" | "error" | "disabled";

export interface AgentState {
  config: AgentConfig;
  status: AgentStatus;
  lastHeartbeat: number | null;
  lastHeartbeatResult: string | null;
  lastActivity: number | null;
  lastError: string | null;
  runCount: number;
  heartbeatCount: number;
  currentRunId: string | null;
  activeCronJobId: string | null;
}

export interface AgentEvent {
  type:
    | "agent:created"
    | "agent:updated"
    | "agent:removed"
    | "agent:status"
    | "agent:heartbeat"
    | "agent:run:start"
    | "agent:run:output"
    | "agent:run:complete"
    | "agent:run:error";
  agentId: string;
  timestamp: number;
  data?: unknown;
}

export interface AgentRunLog {
  id: string;
  agentId: string;
  type: "task" | "heartbeat";
  prompt: string;
  response: string;
  isHeartbeatOk: boolean;
  startedAt: number;
  completedAt: number;
  exitCode: number | null;
  error: string | null;
}
