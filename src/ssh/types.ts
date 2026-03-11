export interface SshHostConfig {
  id: string;
  /** Display name for this host */
  name: string;
  /** Hostname or IP address */
  host: string;
  /** SSH port (default: 22) */
  port: number;
  /** SSH username */
  user: string;
  /** Path to SSH private key (optional, uses ssh-agent/default if not set) */
  identityFile?: string;
  /** Use ~/.ssh/config Host alias instead of host/port/user */
  configHost?: string;
  /** Base directory on remote for workspaces (default: ~/workspaces) */
  remoteBasePath: string;
  /** Whether Claude Code CLI is installed on the remote */
  claudeInstalled: boolean;
  /** Connection status */
  status: "unknown" | "connected" | "error";
  lastCheckedAt?: string;
  lastError?: string;
  createdAt: string;
}

export interface SshRemoteWorkspace {
  id: string;
  /** Which SSH host this workspace belongs to */
  hostId: string;
  /** Display name */
  name: string;
  /** Absolute path on the remote machine */
  remotePath: string;
  /** Git remote URL if it's a cloned repo */
  gitRemote?: string;
  /** Git branch */
  gitBranch?: string;
  createdAt: string;
}

export interface SshRemoteSession {
  id: string;
  /** Which SSH host */
  hostId: string;
  /** Which workspace */
  workspaceId: string;
  /** tmux session name on the remote */
  remoteTmuxSession: string;
  /** tmux window index on the remote */
  remoteTmuxWindow: number;
  /** Session status */
  status: "starting" | "active" | "terminated" | "error";
  /** Remote control URL if available */
  remoteUrl?: string;
  /** Skip permissions flag */
  skipPermissions?: boolean;
  createdAt: string;
  terminatedAt?: string;
  terminationReason?: "user" | "watchdog" | "error";
  error?: string;
}

export interface SshSessionEvent {
  type:
    | "ssh-session:created"
    | "ssh-session:active"
    | "ssh-session:closed"
    | "ssh-session:terminated"
    | "ssh-session:error";
  sessionId: string;
  session?: SshRemoteSession;
  timestamp: number;
}

export interface SshCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}
