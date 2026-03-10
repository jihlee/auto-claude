import { EventEmitter } from "node:events";
import { nanoid } from "nanoid";
import * as tmux from "./tmux.js";
import { loadRemoteSessions, saveRemoteSessions } from "./store.js";
import type { RemoteSession, RemoteSessionEvent, RemoteSessionConfig } from "./types.js";

const TMUX_SESSION = "claude-pulse";

export class RemoteSessionManager extends EventEmitter {
  private static instance: RemoteSessionManager | null = null;
  private sessions = new Map<string, RemoteSession>();
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private config: RemoteSessionConfig = { watchdogIntervalMs: 5000 };

  static getInstance(): RemoteSessionManager {
    if (!RemoteSessionManager.instance) {
      RemoteSessionManager.instance = new RemoteSessionManager();
    }
    return RemoteSessionManager.instance;
  }

  /**
   * Initialize the manager: ensure the tmux session exists,
   * load persisted sessions, reconcile stale entries, and start the watchdog.
   */
  initialize(): void {
    // Ensure the parent tmux session exists
    if (!tmux.sessionExists(TMUX_SESSION)) {
      tmux.createSession(TMUX_SESSION);
    }

    // Load persisted sessions from disk
    const persisted = loadRemoteSessions();
    for (const session of persisted) {
      this.sessions.set(session.id, session);
    }

    // Reconcile: check which persisted sessions still have alive tmux windows
    this.reconcile();

    // Start the watchdog
    this.startWatchdog();
  }

  /**
   * Create a new remote-control Claude session inside a tmux window.
   */
  async createSession(params: {
    projectId: string;
    projectDir: string;
    name: string;
    skipPermissions?: boolean;
  }): Promise<RemoteSession> {
    // Ensure parent tmux session exists
    if (!tmux.sessionExists(TMUX_SESSION)) {
      tmux.createSession(TMUX_SESSION);
    }

    // Create tmux window
    const windowIndex = tmux.createWindow(TMUX_SESSION, params.name);

    // Send cd + claude --worktree as a single command
    const target = `${TMUX_SESSION}:${windowIndex}`;
    const cliFlags = params.skipPermissions ? " --dangerously-skip-permissions" : "";
    const escapedDir = params.projectDir.replace(/'/g, "'\\''");
    tmux.sendKeys(target, `cd '${escapedDir}' && claude${cliFlags} --worktree`);

    // Build session object
    const session: RemoteSession = {
      id: nanoid(8),
      name: params.name,
      projectId: params.projectId,
      projectDir: params.projectDir,
      windowIndex,
      status: "starting",
      createdAt: new Date().toISOString(),
      skipPermissions: params.skipPermissions ?? false,
    };

    // Persist
    this.sessions.set(session.id, session);
    this.persistSessions();

    // Emit created event
    this.emitSessionEvent({
      type: "session:created",
      sessionId: session.id,
      session,
      timestamp: Date.now(),
    });

    // Wait for Claude CLI TUI to render (─── separator line is a reliable marker)
    tmux.waitForPaneContent(TMUX_SESSION, windowIndex, "─────", 30000, 500)
      .then((ready) => {
        const current = this.sessions.get(session.id);
        if (!current || current.status !== "starting") return;

        if (!ready) {
          current.status = "error";
          current.error = "Claude CLI did not start within 30s";
          current.terminatedAt = new Date().toISOString();
          current.terminationReason = "error";
          this.persistSessions();
          this.emitSessionEvent({
            type: "session:error",
            sessionId: session.id,
            session: current,
            timestamp: Date.now(),
          });
          tmux.killWindow(TMUX_SESSION, windowIndex);
          return;
        }

        // TUI is rendered and ready — send /remote-control
        try {
          tmux.sendSlashCommand(target, "/remote-control");
        } catch {
          // Window may have died
        }

        // Wait for "Remote Control" confirmation in the pane content
        tmux.waitForPaneContent(TMUX_SESSION, windowIndex, "Remote Control", 10000, 500)
          .then((activated) => {
            const s = this.sessions.get(session.id);
            if (!s || s.status !== "starting") return;

            // Extract the remote URL from pane content
            if (activated) {
              s.remoteUrl = tmux.extractRemoteUrl(TMUX_SESSION, windowIndex) ?? undefined;
            }

            s.status = "active";
            this.persistSessions();
            this.emitSessionEvent({
              type: "session:active",
              sessionId: session.id,
              session: s,
              timestamp: Date.now(),
            });
          })
          .catch(() => { /* watchdog handles */ });
      })
      .catch(() => {
        // Ignore — watchdog will handle cleanup
      });

    return session;
  }

  /**
   * Close a session by user request. Kills the tmux window and marks it terminated.
   */
  closeSession(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    // Kill the tmux window (safe — killWindow ignores already-dead windows)
    tmux.killWindow(TMUX_SESSION, session.windowIndex);

    // Update state
    session.status = "terminated";
    session.terminatedAt = new Date().toISOString();
    session.terminationReason = "user";

    this.persistSessions();
    this.emitSessionEvent({
      type: "session:closed",
      sessionId,
      session,
      timestamp: Date.now(),
    });

    return true;
  }

  /**
   * Dismiss (remove) a terminated session from the map and store entirely.
   */
  dismissSession(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    if (session.status === "active" || session.status === "starting") return false;

    this.sessions.delete(sessionId);
    this.persistSessions();
    this.emitSessionEvent({
      type: "session:dismissed",
      sessionId,
      timestamp: Date.now(),
    });

    return true;
  }

  /**
   * Rename a session's display name.
   */
  renameSession(sessionId: string, newName: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    session.name = newName;

    // Sync tmux window name for live sessions
    if (session.status === "active" || session.status === "starting") {
      tmux.renameWindow(TMUX_SESSION, session.windowIndex, newName);
    }

    this.persistSessions();
    this.emitSessionEvent({
      type: "session:renamed",
      sessionId,
      session,
      timestamp: Date.now(),
    });

    return true;
  }

  getSession(sessionId: string): RemoteSession | undefined {
    return this.sessions.get(sessionId);
  }

  getAllSessions(): RemoteSession[] {
    return Array.from(this.sessions.values());
  }

  /**
   * Stop the watchdog timer. Call on shutdown.
   */
  stop(): void {
    this.stopWatchdog();
  }

  // ── Private ─────────────────────────────────────────────

  private startWatchdog(): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => this.watchdogCheck(), this.config.watchdogIntervalMs);
  }

  private stopWatchdog(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  /**
   * Periodic check: for each live session, verify the tmux pane process is still alive.
   * If dead, mark the session as terminated by watchdog.
   */
  private watchdogCheck(): void {
    let changed = false;

    for (const session of this.sessions.values()) {
      if (session.status !== "active" && session.status !== "starting") continue;

      const pid = tmux.getPanePid(TMUX_SESSION, session.windowIndex);
      const alive = pid !== null && tmux.isProcessAlive(pid);

      // Additionally check if the command still looks like claude
      const cmd = tmux.getRunningCommand(TMUX_SESSION, session.windowIndex);
      const isClaudeRunning = cmd !== null && cmd.length > 0;

      if (!alive || (!isClaudeRunning && pid === null)) {
        session.status = "terminated";
        session.terminatedAt = new Date().toISOString();
        session.terminationReason = "watchdog";
        changed = true;

        // Attempt to kill the window in case it's still lingering
        tmux.killWindow(TMUX_SESSION, session.windowIndex);

        this.emitSessionEvent({
          type: "session:terminated",
          sessionId: session.id,
          session,
          timestamp: Date.now(),
        });
      } else if (!session.remoteUrl) {
        // Backfill remote URL for sessions missing it
        const url = tmux.extractRemoteUrl(TMUX_SESSION, session.windowIndex);
        if (url) {
          session.remoteUrl = url;
          changed = true;
        }
      }
    }

    if (changed) {
      this.persistSessions();
    }
  }

  /**
   * On startup, reconcile persisted sessions against actual tmux state.
   * Mark stale sessions as terminated.
   */
  private reconcile(): void {
    let changed = false;

    for (const session of this.sessions.values()) {
      if (session.status !== "active" && session.status !== "starting") continue;

      const pid = tmux.getPanePid(TMUX_SESSION, session.windowIndex);
      const alive = pid !== null && tmux.isProcessAlive(pid);

      if (!alive) {
        session.status = "terminated";
        session.terminatedAt = new Date().toISOString();
        session.terminationReason = "watchdog";
        changed = true;
      }
    }

    if (changed) {
      this.persistSessions();
    }
  }

  private persistSessions(): void {
    saveRemoteSessions(Array.from(this.sessions.values()));
  }

  private emitSessionEvent(event: RemoteSessionEvent): void {
    this.emit("session-event", event);
  }
}
