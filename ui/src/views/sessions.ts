import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { gateway } from "../gateway-client.js";

interface RemoteSessionInfo {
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
}

interface ProjectInfo {
  id: string;
  name: string;
  localPath?: string;
}

@customElement("pulse-sessions")
export class PulseSessions extends LitElement {
  @state() private sessions: RemoteSessionInfo[] = [];
  @state() private projects: ProjectInfo[] = [];
  @state() private showCreateForm = false;
  @state() private creating = false;
  @state() private editingSessionId: string | null = null;
  @state() private editingName = "";
  @state() private skipPermissions = false;

  private uptimeTimer: ReturnType<typeof setInterval> | null = null;
  private startingPollTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribers: (() => void)[] = [];

  static styles = css`
    :host { display: block; }
    h2 { font-family: var(--font-display); font-size: 20px; font-weight: 700; letter-spacing: -0.03em; margin-bottom: 20px; }
    h3 { font-family: var(--font-display); font-size: 15px; font-weight: 600; letter-spacing: -0.02em; color: var(--text); margin: 16px 0 8px; }

    .toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }

    button {
      font-family: var(--font-body); font-size: 11px; padding: 6px 14px;
      border-radius: var(--radius-xs); border: 1px solid var(--border);
      background: var(--bg-card); color: var(--text); cursor: pointer;
      transition: all var(--transition);
    }
    button:hover { border-color: var(--accent); }
    button.primary { background: var(--accent); border-color: var(--accent); color: white; font-weight: 500; }
    button.primary:hover { background: var(--accent-hover); }
    button.primary:disabled { opacity: 0.5; cursor: not-allowed; }
    button.danger { border-color: var(--red); color: var(--red); }
    button.danger:hover { background: var(--red-subtle); }
    button.small { font-size: 10px; padding: 3px 8px; }

    .form {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); box-shadow: var(--shadow-sm); padding: 16px; margin-bottom: 16px;
    }
    .form-row { display: flex; gap: 12px; margin-bottom: 10px; align-items: center; }
    .form-row label { font-size: 11px; color: var(--text-dim); min-width: 90px; }
    input, select, textarea {
      font-family: var(--font-body); font-size: 12px; padding: 6px 10px;
      background: var(--bg-inset); border: 1px solid var(--border); border-radius: var(--radius-xs);
      color: var(--text); flex: 1;
    }
    input:focus, select:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-glow); }
    textarea:focus { outline: none; border-color: var(--accent); }

    .section { margin-bottom: 24px; }

    .session-grid {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 16px;
    }

    .session-card {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); box-shadow: var(--shadow-sm); padding: 20px;
      transition: all var(--transition);
    }
    .session-card:hover { border-color: var(--accent); box-shadow: var(--shadow); transform: translateY(-1px); }

    .session-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
    .session-name { font-family: var(--font-display); font-size: 15px; font-weight: 600; }

    .session-dir {
      font-family: var(--font-mono); font-size: 11px; color: var(--text-dim);
      margin-bottom: 8px; word-break: break-all;
    }

    .session-meta { font-family: var(--font-body); display: flex; align-items: center; gap: 12px; font-size: 11px; color: var(--text-dim); }

    .status-dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; }
    .dot-active { background: var(--green); box-shadow: 0 0 8px var(--green-subtle); }
    .dot-starting { background: var(--yellow); box-shadow: 0 0 8px var(--yellow-subtle); animation: pulse 1.5s ease-in-out infinite; }
    .dot-terminated { background: var(--text-muted); }
    .dot-error { background: var(--red); box-shadow: 0 0 8px var(--red-subtle); }

    @keyframes pulse {
      0%, 100% { opacity: 0.4; transform: scale(0.8); }
      50% { opacity: 1; transform: scale(1.2); }
    }

    .status-label { display: flex; align-items: center; gap: 4px; font-size: 11px; }

    .reason-badge {
      font-size: 10px; padding: 2px 6px; border-radius: 20px; font-weight: 500;
    }
    .reason-user { background: var(--bg-inset); color: var(--text-muted); }
    .reason-watchdog { background: var(--yellow-subtle); color: var(--yellow); }
    .reason-error { background: var(--red-subtle); color: var(--red); }

    .error-msg {
      font-size: 10px; color: var(--red); margin-top: 6px;
      word-break: break-all;
    }

    .terminated-header {
      display: flex; justify-content: space-between; align-items: center; cursor: pointer;
      user-select: none;
    }
    .terminated-header h3 { margin: 0; }

    .collapse-icon { font-size: 10px; color: var(--text-dim); transition: transform 0.15s; }
    .collapse-icon.expanded { transform: rotate(90deg); }

    .terminated-list { margin-top: 12px; }

    .terminated-card {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius-sm); padding: 12px; margin-bottom: 8px;
    }

    .terminated-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
    }

    .terminated-info { display: flex; align-items: center; gap: 8px; font-size: 11px; flex: 1; min-width: 0; }
    .terminated-name { font-weight: 600; font-size: 12px; }
    .terminated-time { font-size: 10px; color: var(--text-dim); }

    .remote-url {
      display: flex; align-items: center; gap: 6px;
      margin-bottom: 8px; font-size: 11px;
    }
    .remote-url a {
      color: var(--accent); text-decoration: none;
      word-break: break-all;
    }
    .remote-url a:hover { text-decoration: underline; }
    .copy-btn {
      font-family: var(--font-body); font-size: 10px; padding: 2px 6px; border: 1px solid var(--border);
      border-radius: var(--radius-xs); background: var(--bg-inset); color: var(--text-dim);
      cursor: pointer; flex-shrink: 0;
    }
    .copy-btn:hover { border-color: var(--accent); color: var(--text); }

    .checkbox-row {
      display: flex; align-items: center; gap: 8px;
    }
    .checkbox-row input[type="checkbox"] {
      accent-color: var(--accent);
    }
    .checkbox-row label {
      font-size: 11px; color: var(--text-dim); cursor: pointer;
      display: flex; align-items: center; gap: 6px;
    }

    .empty { font-family: var(--font-body); text-align: center; padding: 60px; color: var(--text-dim); font-size: 13px; }
    .no-path-msg { font-size: 11px; color: var(--text-dim); padding: 8px 0; }
    .session-name { cursor: pointer; }
    .session-name:hover { color: var(--accent); }
    .rename-input {
      font-family: var(--font-display); font-size: 14px; font-weight: 600;
      padding: 2px 6px; background: var(--bg-inset); border: 1px solid var(--accent);
      border-radius: var(--radius-xs); color: var(--text); width: 100%;
      box-sizing: border-box;
    }
    .rename-input:focus { outline: none; border-color: var(--accent); }
  `;

  @state() private terminatedExpanded = false;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchData();

    const unsub = gateway.on("remote-session", () => this.fetchData());
    this.unsubscribers.push(unsub);

    const connUnsub = gateway.on("connection", (data: any) => {
      if (data.connected) this.fetchData();
    });
    this.unsubscribers.push(connUnsub);

    this.uptimeTimer = setInterval(() => this.requestUpdate(), 30000);

    this.startingPollTimer = setInterval(() => {
      if (this.sessions.some(s => s.status === "starting")) this.fetchData();
    }, 2000);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.uptimeTimer) clearInterval(this.uptimeTimer);
    if (this.startingPollTimer) clearInterval(this.startingPollTimer);
    for (const unsub of this.unsubscribers) unsub();
  }

  private async fetchData(): Promise<void> {
    if (!gateway.connected) return;
    try {
      const [sessions, allProjects] = await Promise.all([
        gateway.request("remote-sessions.list"),
        gateway.request("projects.list"),
      ]);
      this.sessions = sessions;
      this.projects = (allProjects as ProjectInfo[]).filter((p) => p.localPath);
    } catch { /* retry on next event */ }
  }

  private async createSession(): Promise<void> {
    const select = this.shadowRoot!.querySelector(".project-select") as HTMLSelectElement;
    if (!select?.value) return;
    this.creating = true;
    try {
      await gateway.request("remote-sessions.create", {
        projectId: select.value,
        skipPermissions: this.skipPermissions,
      });
      this.showCreateForm = false;
      this.fetchData();
    } catch (err) {
      console.error(err);
    } finally {
      this.creating = false;
    }
  }

  private async closeSession(sessionId: string): Promise<void> {
    try {
      await gateway.request("remote-sessions.close", { sessionId });
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async dismissSession(sessionId: string): Promise<void> {
    try {
      await gateway.request("remote-sessions.dismiss", { sessionId });
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async copyUrl(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
    } catch { /* clipboard may not be available */ }
  }

  private async dismissAll(): Promise<void> {
    const terminated = this.sessions.filter((s) => s.status === "terminated" || s.status === "error");
    try {
      await Promise.all(terminated.map((s) => gateway.request("remote-sessions.dismiss", { sessionId: s.id })));
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private startRename(session: RemoteSessionInfo): void {
    this.editingSessionId = session.id;
    this.editingName = session.name;
    this.updateComplete.then(() => {
      const input = this.shadowRoot!.querySelector(".rename-input") as HTMLInputElement;
      input?.focus();
      input?.select();
    });
  }

  private async commitRename(): Promise<void> {
    if (!this.editingSessionId) return;
    try {
      await gateway.request("remote-sessions.rename", {
        sessionId: this.editingSessionId,
        name: this.editingName,
      });
      this.fetchData();
    } catch (err) {
      console.error(err);
    } finally {
      this.editingSessionId = null;
    }
  }

  private handleRenameKeydown(e: KeyboardEvent): void {
    if (e.key === "Enter") {
      e.preventDefault();
      this.commitRename();
    } else if (e.key === "Escape") {
      this.editingSessionId = null;
    }
  }

  private formatUptime(createdAt: string): string {
    const ms = Date.now() - new Date(createdAt).getTime();
    const mins = Math.floor(ms / 60000);
    const hours = Math.floor(mins / 60);
    if (hours > 0) return `${hours}h ${mins % 60}m`;
    return `${mins}m`;
  }

  private formatTimestamp(iso: string): string {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: "short", day: "numeric",
      hour: "2-digit", minute: "2-digit",
    });
  }

  render() {
    const active = this.sessions.filter((s) => s.status === "starting" || s.status === "active");
    const terminated = this.sessions.filter((s) => s.status === "terminated" || s.status === "error");

    // Auto-expand terminated section if it has items
    const showTerminated = this.terminatedExpanded || terminated.length > 0;

    return html`
      <div class="toolbar">
        <h2>Claude Code Remote Control</h2>
        <button class="primary" @click=${() => (this.showCreateForm = !this.showCreateForm)}>
          ${this.showCreateForm ? "Cancel" : "+ New Remote"}
        </button>
      </div>

      ${this.showCreateForm ? this.renderCreateForm() : ""}

      <div class="section">
        <h3>Active Remotes</h3>
        ${active.length === 0
          ? html`<div class="empty">No active remotes</div>`
          : html`
            <div class="session-grid">
              ${active.map((s) => html`
                <div class="session-card">
                  <div class="session-header">
                    ${this.editingSessionId === s.id
                      ? html`<input class="rename-input"
                          .value=${this.editingName}
                          @input=${(e: InputEvent) => { this.editingName = (e.target as HTMLInputElement).value; }}
                          @blur=${() => this.commitRename()}
                          @keydown=${(e: KeyboardEvent) => this.handleRenameKeydown(e)}
                        />`
                      : html`<span class="session-name" @dblclick=${() => this.startRename(s)} title="Double-click to rename">${s.name}</span>`
                    }
                    <button class="danger small" @click=${() => this.closeSession(s.id)}>Close</button>
                  </div>
                  <div class="session-dir">${s.projectDir}</div>
                  ${s.remoteUrl ? html`
                    <div class="remote-url">
                      <a href=${s.remoteUrl} target="_blank">${s.remoteUrl}</a>
                      <button class="copy-btn" @click=${() => this.copyUrl(s.remoteUrl!)}>Copy</button>
                    </div>
                  ` : ""}
                  <div class="session-meta">
                    <span class="status-label">
                      <span class="status-dot dot-${s.status}"></span>
                      ${s.status}
                    </span>
                    <span>Uptime: ${this.formatUptime(s.createdAt)}</span>
                  </div>
                </div>
              `)}
            </div>
          `}
      </div>

      <div class="section">
        <div class="terminated-header" @click=${() => (this.terminatedExpanded = !this.terminatedExpanded)}>
          <h3>Terminated Remotes (${terminated.length})</h3>
          <span class="collapse-icon ${showTerminated && this.terminatedExpanded ? "expanded" : ""}">&#9654;</span>
        </div>
        ${this.terminatedExpanded ? html`
          <div class="terminated-list">
            ${terminated.length === 0
              ? html`<div style="font-size:11px;color:var(--text-dim);padding:8px 0">No terminated remotes</div>`
              : html`
                <div style="display:flex;justify-content:flex-end;margin-bottom:8px">
                  <button class="small" @click=${() => this.dismissAll()}>Clear All</button>
                </div>
                ${terminated.map((s) => html`
                  <div class="terminated-card">
                    <div class="terminated-row">
                      <div class="terminated-info">
                        <span class="terminated-name">${s.name}</span>
                        ${s.terminationReason ? html`
                          <span class="reason-badge reason-${s.terminationReason}">${s.terminationReason}</span>
                        ` : ""}
                        ${s.terminatedAt ? html`
                          <span class="terminated-time">${this.formatTimestamp(s.terminatedAt)}</span>
                        ` : ""}
                      </div>
                      <button class="small" @click=${() => this.dismissSession(s.id)}>Dismiss</button>
                    </div>
                    ${s.error ? html`<div class="error-msg">${s.error}</div>` : ""}
                  </div>
                `)}
              `}
          </div>
        ` : ""}
      </div>
    `;
  }

  private renderCreateForm() {
    if (this.projects.length === 0) {
      return html`
        <div class="form">
          <div class="no-path-msg">
            No projects with local path configured. Set a local path in Projects first.
          </div>
        </div>
      `;
    }

    return html`
      <div class="form">
        <div class="form-row">
          <label>Project</label>
          <select class="project-select" required>
            ${this.projects.map((p) => html`
              <option value=${p.id}>${p.name} — ${p.localPath}</option>
            `)}
          </select>
        </div>
        <div class="form-row checkbox-row">
          <label>
            <input type="checkbox" .checked=${this.skipPermissions}
                   @change=${(e: Event) => { this.skipPermissions = (e.target as HTMLInputElement).checked; }} />
            Skip Permissions (--dangerously-skip-permissions)
          </label>
        </div>
        <div class="form-row" style="justify-content:flex-end">
          <button class="primary" @click=${() => this.createSession()} ?disabled=${this.creating}>
            ${this.creating ? "Creating..." : "Create Remote"}
          </button>
        </div>
      </div>
    `;
  }
}
