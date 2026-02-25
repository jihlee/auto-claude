export interface HeartbeatSchedule {
  agentId: string;
  cronJobId: string;
  cronJobName: string;
  intervalMs: number;
  nextRunAt: number;
  enabled: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface HeartbeatEvent {
  type: "heartbeat:tick" | "heartbeat:skip" | "heartbeat:error" | "heartbeat:complete";
  agentId: string;
  timestamp: number;
  reason?: string;
  data?: unknown;
}
