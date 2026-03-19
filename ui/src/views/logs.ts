import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { gateway } from "../gateway-client.js";

interface LogEntry {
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

interface SystemLogEntry {
  id: number;
  timestamp: number;
  level: "info" | "warn" | "error" | "debug";
  category: string;
  message: string;
  detail?: string;
}

type LogTab = "agent" | "system";

@customElement("pulse-logs")
export class PulseLogs extends LitElement {
  @state() private logs: LogEntry[] = [];
  @state() private systemLogs: SystemLogEntry[] = [];
  @state() private selectedLog: LogEntry | null = null;
  @state() private selectedSystemLog: SystemLogEntry | null = null;
  @state() private filterAgent = "";
  @state() private activeTab: LogTab = "system";
  @state() private systemLevelFilter = "";
  @state() private systemCategoryFilter = "";
  @state() private autoRefresh = true;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribers: (() => void)[] = [];

  static styles = css`
    :host { display: block; }

    h2 {
      font-family: var(--font-display);
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.03em;
      margin-bottom: 20px;
    }

    .tabs {
      display: flex;
      gap: 0;
      margin-bottom: 16px;
      border-bottom: 1px solid var(--border);
    }

    .tab {
      padding: 8px 16px;
      font-size: 12px;
      font-family: inherit;
      font-weight: 600;
      cursor: pointer;
      border: none;
      background: none;
      color: var(--text-dim);
      border-bottom: 2px solid transparent;
      transition: all 0.15s;
    }

    .tab:hover { color: var(--text); }

    .tab.active {
      color: var(--accent-light);
      border-bottom-color: var(--accent);
    }

    .toolbar {
      display: flex;
      gap: 12px;
      margin-bottom: 16px;
      align-items: center;
      flex-wrap: wrap;
    }

    select, input {
      font-family: var(--font-body);
      font-size: 12px;
      padding: 6px 10px;
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-xs);
      color: var(--text);
    }

    input:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-glow); }
    select:focus { outline: none; border-color: var(--accent); }

    .log-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .log-entry {
      display: grid;
      grid-template-columns: 80px 70px 100px 1fr 80px;
      gap: 8px;
      padding: 10px 14px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      font-family: var(--font-body);
      font-size: 12px;
      cursor: pointer;
      box-shadow: var(--shadow-sm);
      transition: all var(--transition);
      align-items: center;
    }

    .log-entry:hover {
      border-color: var(--accent);
      box-shadow: var(--shadow);
    }

    .log-entry.selected {
      border-color: var(--accent);
      background: var(--accent-subtle);
    }

    .type-badge {
      font-family: var(--font-body);
      font-size: 10px;
      padding: 2px 6px;
      border-radius: 20px;
      text-align: center;
      font-weight: 600;
    }

    .type-task { background: var(--blue-subtle); color: var(--blue); }
    .type-heartbeat { background: var(--green-subtle); color: var(--green); }
    .type-heartbeat.ok { background: var(--bg-inset); color: var(--text-muted); }

    .prompt-preview {
      color: var(--text-dim);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .exit-code {
      text-align: right;
    }

    .exit-ok { color: var(--green); }
    .exit-err { color: var(--red); }

    .detail-panel {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      padding: 16px;
      margin-top: 16px;
    }

    .detail-panel h3 {
      font-family: var(--font-display);
      font-size: 14px;
      margin-bottom: 12px;
    }

    .detail-section {
      margin-bottom: 12px;
    }

    .detail-label {
      font-family: var(--font-body);
      font-size: 10px;
      font-weight: 600;
      color: var(--text-dim);
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin-bottom: 4px;
    }

    .detail-content {
      font-family: var(--font-mono);
      font-size: 11px;
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: 10px;
      white-space: pre-wrap;
      max-height: 300px;
      overflow-y: auto;
      word-break: break-word;
    }

    .meta-row {
      font-family: var(--font-body);
      display: flex;
      gap: 16px;
      font-size: 11px;
      color: var(--text-dim);
      margin-bottom: 12px;
      flex-wrap: wrap;
    }

    .meta-row span { color: var(--text); }

    .empty {
      font-family: var(--font-body);
      text-align: center;
      padding: 60px;
      color: var(--text-dim);
      font-size: 13px;
    }

    button {
      font-family: var(--font-body);
      font-size: 11px;
      padding: 4px 10px;
      border-radius: var(--radius-xs);
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--text);
      cursor: pointer;
    }

    button:hover { border-color: var(--accent); }

    /* System log styles */
    .sys-log-entry {
      display: grid;
      grid-template-columns: 70px 56px 72px 1fr;
      gap: 8px;
      padding: 6px 12px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 4px;
      font-size: 11px;
      align-items: center;
      cursor: pointer;
    }

    .sys-log-entry:hover { border-color: var(--accent); }

    .sys-log-entry.selected {
      border-color: var(--accent-light);
      background: var(--bg-hover);
    }

    .sys-log-entry.level-error { border-left: 3px solid var(--red); }
    .sys-log-entry.level-warn { border-left: 3px solid var(--yellow, #f5a623); }
    .sys-log-entry.level-info { border-left: 3px solid var(--blue); }
    .sys-log-entry.level-debug { border-left: 3px solid var(--text-dim); }

    .level-badge {
      font-size: 9px;
      padding: 1px 5px;
      border-radius: 3px;
      text-align: center;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    .level-error .level-badge { background: rgba(255,82,82,0.15); color: var(--red); }
    .level-warn .level-badge { background: rgba(245,166,35,0.15); color: var(--yellow, #f5a623); }
    .level-info .level-badge { background: rgba(79,195,247,0.15); color: var(--blue); }
    .level-debug .level-badge { background: rgba(136,136,153,0.1); color: var(--text-dim); }

    .sys-category {
      font-size: 10px;
      color: var(--accent-light);
      font-weight: 600;
    }

    .sys-message {
      color: var(--text);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .sys-time {
      color: var(--text-dim);
      font-size: 10px;
    }

    .auto-toggle {
      margin-left: auto;
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      color: var(--text-dim);
    }

    .auto-toggle input { width: auto; }

    .btn-danger {
      color: var(--red);
      border-color: var(--red);
    }
    .btn-danger:hover { background: rgba(255,82,82,0.1); }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchData();
    this.pollTimer = setInterval(() => {
      if (this.autoRefresh) this.fetchData();
    }, 5000);
    this.unsubscribers.push(gateway.on("agent", () => {
      if (this.activeTab === "agent") this.fetchLogs();
    }));
    this.unsubscribers.push(gateway.on("connection", (data: any) => {
      if (data.connected) this.fetchData();
    }));
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.pollTimer) clearInterval(this.pollTimer);
    for (const unsub of this.unsubscribers) unsub();
  }

  private fetchData(): void {
    if (this.activeTab === "agent") {
      this.fetchLogs();
    } else {
      this.fetchSystemLogs();
    }
  }

  private async fetchLogs(): Promise<void> {
    if (!gateway.connected) return;
    try {
      const params: Record<string, unknown> = { limit: 100 };
      if (this.filterAgent) params.agentId = this.filterAgent;
      this.logs = await gateway.request("logs.list", params);
    } catch {
      // retry on next poll
    }
  }

  private async fetchSystemLogs(): Promise<void> {
    if (!gateway.connected) return;
    try {
      const params: Record<string, unknown> = { limit: 200 };
      if (this.systemLevelFilter) params.level = this.systemLevelFilter;
      if (this.systemCategoryFilter) params.category = this.systemCategoryFilter;
      this.systemLogs = await gateway.request("system-logs.list", params);
    } catch {
      // retry on next poll
    }
  }

  private async clearSystemLogs(): Promise<void> {
    if (!gateway.connected) return;
    try {
      await gateway.request("system-logs.clear");
      this.systemLogs = [];
    } catch {
      // ignore
    }
  }

  private formatTime(ts: number): string {
    const d = new Date(ts);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) return d.toLocaleTimeString();
    return d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  private formatDuration(start: number, end: number): string {
    const ms = end - start;
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    return `${(ms / 60000).toFixed(1)}m`;
  }

  private switchTab(tab: LogTab): void {
    this.activeTab = tab;
    this.selectedLog = null;
    this.selectedSystemLog = null;
    this.fetchData();
  }

  private renderSystemLogs() {
    const reversed = [...this.systemLogs].reverse();
    const categories = [...new Set(this.systemLogs.map((l) => l.category))].sort();

    return html`
      <div class="toolbar">
        <select @change=${(e: Event) => {
          this.systemLevelFilter = (e.target as HTMLSelectElement).value;
          this.fetchSystemLogs();
        }}>
          <option value="">All levels</option>
          <option value="error" ?selected=${this.systemLevelFilter === "error"}>Error</option>
          <option value="warn" ?selected=${this.systemLevelFilter === "warn"}>Warn</option>
          <option value="info" ?selected=${this.systemLevelFilter === "info"}>Info</option>
          <option value="debug" ?selected=${this.systemLevelFilter === "debug"}>Debug</option>
        </select>
        <select @change=${(e: Event) => {
          this.systemCategoryFilter = (e.target as HTMLSelectElement).value;
          this.fetchSystemLogs();
        }}>
          <option value="">All categories</option>
          ${categories.map((c) => html`<option value=${c} ?selected=${this.systemCategoryFilter === c}>${c}</option>`)}
        </select>
        <button @click=${() => this.fetchSystemLogs()}>Refresh</button>
        <button class="btn-danger" @click=${() => this.clearSystemLogs()}>Clear</button>
        <label class="auto-toggle">
          <input type="checkbox" .checked=${this.autoRefresh}
            @change=${(e: Event) => { this.autoRefresh = (e.target as HTMLInputElement).checked; }} />
          Auto-refresh
        </label>
      </div>

      ${reversed.length === 0
        ? html`<div class="empty">No system logs yet.</div>`
        : html`
            <div class="log-list">
              ${reversed.map((log) => html`
                <div class="sys-log-entry level-${log.level} ${this.selectedSystemLog?.id === log.id ? "selected" : ""}"
                  @click=${() => { this.selectedSystemLog = this.selectedSystemLog?.id === log.id ? null : log; }}>
                  <span class="sys-time">${this.formatTime(log.timestamp)}</span>
                  <span class="level-badge">${log.level}</span>
                  <span class="sys-category">${log.category}</span>
                  <span class="sys-message">${log.message}</span>
                </div>
              `)}
            </div>
          `}

      ${this.selectedSystemLog
        ? html`
            <div class="detail-panel">
              <h3>System Log Detail</h3>
              <div class="meta-row">
                <div>Level: <span>${this.selectedSystemLog.level}</span></div>
                <div>Category: <span>${this.selectedSystemLog.category}</span></div>
                <div>Time: <span>${new Date(this.selectedSystemLog.timestamp).toLocaleString()}</span></div>
                <div>ID: <span>${this.selectedSystemLog.id}</span></div>
              </div>
              <div class="detail-section">
                <div class="detail-label">Message</div>
                <div class="detail-content">${this.selectedSystemLog.message}</div>
              </div>
              ${this.selectedSystemLog.detail
                ? html`
                  <div class="detail-section">
                    <div class="detail-label">Detail</div>
                    <div class="detail-content">${this.selectedSystemLog.detail}</div>
                  </div>
                `
                : ""}
            </div>
          `
        : ""}
    `;
  }

  private renderAgentLogs() {
    const reversedLogs = [...this.logs].reverse();

    return html`
      <div class="toolbar">
        <input
          placeholder="Filter by agent ID..."
          .value=${this.filterAgent}
          @input=${(e: Event) => {
            this.filterAgent = (e.target as HTMLInputElement).value;
            this.fetchLogs();
          }}
        />
        <button @click=${() => this.fetchLogs()}>Refresh</button>
        <label class="auto-toggle">
          <input type="checkbox" .checked=${this.autoRefresh}
            @change=${(e: Event) => { this.autoRefresh = (e.target as HTMLInputElement).checked; }} />
          Auto-refresh
        </label>
      </div>

      ${reversedLogs.length === 0
        ? html`<div class="empty">No logs yet. Run a task or wait for a heartbeat.</div>`
        : html`
            <div class="log-list">
              ${reversedLogs.map(
                (log) => html`
                  <div
                    class="log-entry ${this.selectedLog?.id === log.id ? "selected" : ""}"
                    @click=${() => (this.selectedLog = this.selectedLog?.id === log.id ? null : log)}
                  >
                    <span class="type-badge type-${log.type} ${log.isHeartbeatOk ? "ok" : ""}">
                      ${log.type === "heartbeat" ? (log.isHeartbeatOk ? "HB OK" : "HB") : "TASK"}
                    </span>
                    <span style="color:var(--text-dim)">${log.agentId.slice(0, 8)}</span>
                    <span style="color:var(--text-dim)">${this.formatTime(log.startedAt)}</span>
                    <span class="prompt-preview">
                      ${log.type === "heartbeat" ? (log.isHeartbeatOk ? "All clear" : log.response.slice(0, 80)) : log.prompt.slice(0, 80)}
                    </span>
                    <span class="exit-code ${log.exitCode === 0 ? "exit-ok" : "exit-err"}">
                      ${this.formatDuration(log.startedAt, log.completedAt)}
                    </span>
                  </div>
                `
              )}
            </div>
          `}

      ${this.selectedLog
        ? html`
            <div class="detail-panel">
              <h3>Run Details</h3>
              <div class="meta-row">
                <div>Type: <span>${this.selectedLog.type}</span></div>
                <div>Agent: <span>${this.selectedLog.agentId}</span></div>
                <div>Exit: <span>${this.selectedLog.exitCode}</span></div>
                <div>Duration: <span>${this.formatDuration(this.selectedLog.startedAt, this.selectedLog.completedAt)}</span></div>
              </div>
              ${this.selectedLog.error
                ? html`
                    <div class="detail-section">
                      <div class="detail-label">Error</div>
                      <div class="detail-content" style="color:var(--red)">${this.selectedLog.error}</div>
                    </div>
                  `
                : ""}
              <div class="detail-section">
                <div class="detail-label">Prompt</div>
                <div class="detail-content">${this.selectedLog.prompt}</div>
              </div>
              <div class="detail-section">
                <div class="detail-label">Response</div>
                <div class="detail-content">${this.selectedLog.response || "(empty)"}</div>
              </div>
            </div>
          `
        : ""}
    `;
  }

  render() {
    return html`
      <h2>Logs</h2>

      <div class="tabs">
        <button class="tab ${this.activeTab === "system" ? "active" : ""}" @click=${() => this.switchTab("system")}>
          System Events
        </button>
        <button class="tab ${this.activeTab === "agent" ? "active" : ""}" @click=${() => this.switchTab("agent")}>
          Agent Runs
        </button>
      </div>

      ${this.activeTab === "system" ? this.renderSystemLogs() : this.renderAgentLogs()}
    `;
  }
}
