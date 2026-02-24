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

@customElement("pulse-logs")
export class PulseLogs extends LitElement {
  @state() private logs: LogEntry[] = [];
  @state() private selectedLog: LogEntry | null = null;
  @state() private filterAgent = "";
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  static styles = css`
    :host { display: block; }

    h2 {
      font-size: 18px;
      font-weight: 700;
      margin-bottom: 20px;
    }

    .toolbar {
      display: flex;
      gap: 12px;
      margin-bottom: 16px;
      align-items: center;
    }

    select, input {
      font-family: inherit;
      font-size: 12px;
      padding: 6px 10px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 4px;
      color: var(--text);
    }

    .log-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .log-entry {
      display: grid;
      grid-template-columns: 80px 70px 100px 1fr 80px;
      gap: 8px;
      padding: 8px 12px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 4px;
      font-size: 11px;
      cursor: pointer;
      transition: border-color 0.15s;
      align-items: center;
    }

    .log-entry:hover {
      border-color: var(--accent);
    }

    .log-entry.selected {
      border-color: var(--accent-light);
      background: var(--bg-hover);
    }

    .type-badge {
      font-size: 10px;
      padding: 2px 6px;
      border-radius: 4px;
      text-align: center;
      font-weight: 600;
    }

    .type-task { background: rgba(79,195,247,0.15); color: var(--blue); }
    .type-heartbeat { background: rgba(0,210,160,0.15); color: var(--green); }
    .type-heartbeat.ok { background: rgba(136,136,153,0.15); color: var(--text-dim); }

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
      padding: 16px;
      margin-top: 16px;
    }

    .detail-panel h3 {
      font-size: 13px;
      margin-bottom: 12px;
    }

    .detail-section {
      margin-bottom: 12px;
    }

    .detail-label {
      font-size: 10px;
      color: var(--text-dim);
      text-transform: uppercase;
      letter-spacing: 1px;
      margin-bottom: 4px;
    }

    .detail-content {
      font-size: 11px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 10px;
      white-space: pre-wrap;
      max-height: 300px;
      overflow-y: auto;
      word-break: break-word;
    }

    .meta-row {
      display: flex;
      gap: 16px;
      font-size: 11px;
      color: var(--text-dim);
      margin-bottom: 12px;
    }

    .meta-row span { color: var(--text); }

    .empty {
      text-align: center;
      padding: 40px;
      color: var(--text-dim);
      font-size: 12px;
    }

    button {
      font-family: inherit;
      font-size: 11px;
      padding: 4px 10px;
      border-radius: 4px;
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--text);
      cursor: pointer;
    }

    button:hover { border-color: var(--accent); }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchLogs();
    this.pollTimer = setInterval(() => this.fetchLogs(), 5000);
    gateway.on("agent", () => this.fetchLogs());
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.pollTimer) clearInterval(this.pollTimer);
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

  private formatTime(ts: number): string {
    return new Date(ts).toLocaleTimeString();
  }

  private formatDuration(start: number, end: number): string {
    const ms = end - start;
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    return `${(ms / 60000).toFixed(1)}m`;
  }

  render() {
    const reversedLogs = [...this.logs].reverse();

    return html`
      <h2>Logs</h2>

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
}
