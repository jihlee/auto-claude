export interface RemoteSession {
  id: string;
  name: string;
  projectId: string;
  projectDir: string;
  windowIndex: number;
  status: "starting" | "active" | "terminated" | "error";
  createdAt: string;
  terminatedAt?: string;
  terminationReason?: "user" | "watchdog" | "error";
  error?: string;
  remoteUrl?: string;
  skipPermissions?: boolean;
}

export interface RemoteSessionEvent {
  type:
    | "session:created"
    | "session:active"
    | "session:closed"
    | "session:terminated"
    | "session:error"
    | "session:dismissed"
    | "session:renamed";
  sessionId: string;
  session?: RemoteSession;
  timestamp: number;
}

export interface RemoteSessionConfig {
  watchdogIntervalMs: number;
}
