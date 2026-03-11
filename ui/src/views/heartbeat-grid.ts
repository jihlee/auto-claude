import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { gateway } from "../gateway-client.js";

/**
 * Airflow-style DAG grid view for agent heartbeat/run history.
 *
 * Layout:
 * - Rows = agents
 * - Columns = recent runs (newest on right)
 * - Each cell is a colored square representing run status
 * - Colors: green=success, red=failed, yellow=warning, blue=running, gray=no data
 *
 * Inspired by Apache Airflow's Grid View:
 * https://airflow.apache.org/docs/apache-airflow/stable/ui.html
 */

interface AgentInfo {
  id: string;
  name: string;
  status: string;
  model: string;
  role: string;
  projectId?: string;
  runCount: number;
  heartbeatCount: number;
  heartbeatEnabled: boolean;
  heartbeatInterval: number;
  lastActivity: number | null;
  lastHeartbeat: number | null;
}

interface RunCell {
  id: string;
  agentId: string;
  type: "task" | "heartbeat";
  status: "success" | "failed" | "warning" | "running";
  startedAt: number;
  completedAt: number;
  durationMs: number;
  exitCode: number | null;
  isHeartbeatOk: boolean;
  error: string | null;
  promptPreview: string;
  responsePreview: string;
}

@customElement("pulse-heartbeat-grid")
export class PulseHeartbeatGrid extends LitElement {
  @state() private agents: AgentInfo[] = [];
  @state() private history: RunCell[] = [];
  @state() private selectedCell: RunCell | null = null;
  @state() private maxColumns = 25;
  @state() private loading = true;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribers: (() => void)[] = [];

  static styles = css`
    :host { display: block; }

    h2 {
      font-family: var(--font-display);
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.03em;
      margin-bottom: 6px;
    }

    .subtitle {
      font-family: var(--font-body);
      font-size: 12px;
      color: var(--text-muted);
      margin-bottom: 16px;
    }

    .toolbar {
      display: flex; justify-content: space-between; align-items: center;
      margin-bottom: 16px;
    }

    .range-selector {
      display: flex; gap: 4px; align-items: center;
    }
    .range-btn {
      font-family: var(--font-body); font-size: 10px; padding: 4px 10px;
      border-radius: var(--radius-xs); border: 1px solid var(--border);
      background: var(--bg-card); color: var(--text-muted); cursor: pointer;
      transition: all var(--transition);
    }
    .range-btn:hover { border-color: var(--accent); color: var(--text); }
    .range-btn.active { background: var(--accent); color: white; border-color: var(--accent); }

    .grid-container {
      overflow-x: auto;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 20px;
      box-shadow: var(--shadow-sm);
    }

    .grid {
      display: grid;
      gap: 0;
      min-width: fit-content;
    }

    .grid-header {
      display: contents;
    }

    .grid-header-cell {
      font-size: 9px;
      color: var(--text-muted);
      text-align: center;
      padding: 4px 2px;
      white-space: nowrap;
      transform: rotate(-45deg);
      transform-origin: bottom left;
      height: 40px;
      display: flex;
      align-items: flex-end;
      justify-content: center;
    }

    .grid-row {
      display: contents;
    }

    .agent-label {
      font-family: var(--font-body);
      font-size: 12px;
      font-weight: 600;
      padding: 6px 12px 6px 0;
      white-space: nowrap;
      display: flex;
      align-items: center;
      gap: 6px;
      border-bottom: 1px solid var(--border-subtle);
      min-width: 140px;
    }

    .agent-label .status-indicator {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }

    .agent-label .meta {
      font-size: 10px;
      color: var(--text-muted);
      font-weight: 400;
    }

    .cell {
      width: 22px;
      height: 22px;
      margin: 2px;
      border-radius: 4px;
      cursor: pointer;
      transition: all 0.1s;
      border: 1px solid transparent;
    }

    .cell:hover {
      transform: scale(1.25);
      box-shadow: 0 0 8px currentColor;
      z-index: 1;
      position: relative;
    }

    .cell.selected {
      border-color: var(--accent);
      transform: scale(1.25);
      box-shadow: 0 0 6px var(--accent);
    }

    .cell-success { background: var(--cell-success, var(--green)); }
    .cell-failed { background: var(--cell-failed, var(--red)); }
    .cell-warning { background: var(--cell-warning, var(--yellow)); }
    .cell-running { background: var(--cell-running, var(--accent)); animation: pulse-cell 1.5s ease-in-out infinite; }
    .cell-empty { background: var(--border); opacity: 0.3; }

    @keyframes pulse-cell {
      0%, 100% { opacity: 0.6; }
      50% { opacity: 1; }
    }

    .cell-row {
      display: flex;
      align-items: center;
      border-bottom: 1px solid var(--border-subtle);
      padding: 2px 0;
    }

    .cells-container {
      display: flex;
      align-items: center;
    }

    /* Tooltip */
    .cell-wrapper {
      position: relative;
      display: inline-flex;
    }

    .cell-wrapper:hover .tooltip {
      display: block;
    }

    .tooltip {
      display: none;
      position: absolute;
      bottom: 100%;
      left: 50%;
      transform: translateX(-50%);
      background: var(--bg-card-elevated);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: 8px 12px;
      font-family: var(--font-body);
      font-size: 10px;
      white-space: nowrap;
      z-index: 10;
      pointer-events: none;
      box-shadow: var(--shadow-md);
    }

    .tooltip .tt-status { font-weight: 600; }
    .tooltip .tt-time { color: var(--text-muted); }

    /* Legend */
    .legend {
      display: flex;
      gap: 16px;
      margin-top: 12px;
      font-family: var(--font-body);
      font-size: 10px;
      color: var(--text-muted);
    }

    .legend-item {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .legend-swatch {
      width: 12px;
      height: 12px;
      border-radius: 3px;
    }

    /* Detail panel */
    .detail-panel {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 20px;
      margin-top: 16px;
      box-shadow: var(--shadow-sm);
    }

    .detail-panel h3 {
      font-family: var(--font-display);
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.02em;
      margin-bottom: 10px;
    }

    .detail-meta {
      display: flex;
      gap: 16px;
      font-size: 11px;
      color: var(--text-muted);
      margin-bottom: 10px;
    }
    .detail-meta span { color: var(--text); }

    .detail-content {
      font-family: var(--font-mono);
      font-size: 11px;
      background: var(--bg-inset);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-xs);
      padding: 10px;
      white-space: pre-wrap;
      max-height: 200px;
      overflow-y: auto;
      word-break: break-word;
      color: var(--text-muted);
    }

    /* Timeline bar */
    .timeline-bar {
      display: flex;
      align-items: center;
      gap: 2px;
      margin-top: 12px;
    }
    .timeline-segment {
      height: 6px;
      border-radius: 3px;
      min-width: 2px;
    }

    .loading { text-align: center; padding: 40px; color: var(--text-muted); font-family: var(--font-body); }
    .empty { text-align: center; padding: 40px; color: var(--text-muted); font-family: var(--font-body); font-size: 12px; }

    button {
      font-family: var(--font-body); font-size: 11px; padding: 4px 10px;
      border-radius: var(--radius-xs); border: 1px solid var(--border);
      background: var(--bg-card); color: var(--text); cursor: pointer;
      transition: all var(--transition);
    }
    button:hover { border-color: var(--accent); }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchData();
    this.pollTimer = setInterval(() => this.fetchData(), 5000);
    this.unsubscribers.push(gateway.on("agent", () => this.fetchData()));
    this.unsubscribers.push(gateway.on("heartbeat", () => this.fetchData()));
    this.unsubscribers.push(gateway.on("connection", (data: any) => {
      if (data.connected) this.fetchData();
    }));
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.pollTimer) clearInterval(this.pollTimer);
    for (const unsub of this.unsubscribers) unsub();
  }

  private async fetchData(): Promise<void> {
    if (!gateway.connected) return;
    try {
      const [statusData, historyData] = await Promise.all([
        gateway.request("status"),
        gateway.request("heartbeat.history", { limit: 200 }),
      ]);
      this.agents = statusData.agents ?? [];
      this.history = historyData;
      this.loading = false;
    } catch { /* retry on next poll */ }
  }

  private formatTime(ts: number): string {
    const d = new Date(ts);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  private formatDuration(ms: number): string {
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    return `${(ms / 60000).toFixed(1)}m`;
  }

  private setColumns(n: number): void {
    this.maxColumns = n;
  }

  render() {
    if (this.loading) {
      return html`<div class="loading">Loading heartbeat data...</div>`;
    }

    if (this.agents.length === 0) {
      return html`
        <h2>Agent Activity Grid</h2>
        <div class="subtitle">Airflow-style visualization of agent runs and heartbeats</div>
        <div class="empty">No agents configured. Create agents and run tasks to see activity here.</div>
      `;
    }

    // Build grid data: for each agent, get their recent runs
    const agentRuns = new Map<string, RunCell[]>();
    for (const agent of this.agents) {
      const runs = this.history
        .filter((h) => h.agentId === agent.id)
        .sort((a, b) => a.startedAt - b.startedAt)
        .slice(-this.maxColumns);
      agentRuns.set(agent.id, runs);
    }

    // Find max columns across all agents for alignment
    let maxRuns = 0;
    for (const runs of agentRuns.values()) {
      maxRuns = Math.max(maxRuns, runs.length);
    }
    maxRuns = Math.max(maxRuns, 1);

    return html`
      <div class="toolbar">
        <div>
          <h2>Agent Activity Grid</h2>
          <div class="subtitle">Rows = agents, Columns = recent runs (newest right)</div>
        </div>
        <div class="range-selector">
          <span style="font-size:10px;color:var(--text-dim)">Show last:</span>
          ${[10, 25, 50, 100].map((n) => html`
            <button class="range-btn ${this.maxColumns === n ? "active" : ""}" @click=${() => this.setColumns(n)}>${n}</button>
          `)}
        </div>
      </div>

      <div class="grid-container">
        ${this.agents.map((agent) => {
          const runs = agentRuns.get(agent.id) ?? [];
          // Pad with empty cells on the left
          const padding = maxRuns - runs.length;

          return html`
            <div class="cell-row">
              <div class="agent-label">
                <span class="status-indicator" style="background: ${
                  agent.status === "running" ? "var(--yellow)" :
                  agent.status === "heartbeat" ? "var(--accent-light)" :
                  agent.status === "error" ? "var(--red)" :
                  "var(--green)"
                }"></span>
                <div>
                  <div>${agent.name}</div>
                  <div class="meta">${agent.role} / ${agent.model}</div>
                </div>
              </div>
              <div class="cells-container">
                ${Array(padding).fill(null).map(() => html`
                  <div class="cell cell-empty" title="No data"></div>
                `)}
                ${runs.map((run) => html`
                  <div class="cell-wrapper">
                    <div
                      class="cell cell-${run.status} ${this.selectedCell?.id === run.id ? "selected" : ""}"
                      @click=${() => { this.selectedCell = this.selectedCell?.id === run.id ? null : run; }}
                    ></div>
                    <div class="tooltip">
                      <div class="tt-status" style="color: ${
                        run.status === "success" ? "var(--green)" :
                        run.status === "failed" ? "var(--red)" :
                        run.status === "warning" ? "var(--yellow)" :
                        "var(--accent-light)"
                      }">${run.type.toUpperCase()} - ${run.status}</div>
                      <div class="tt-time">${this.formatTime(run.startedAt)} (${this.formatDuration(run.durationMs)})</div>
                      ${run.error ? html`<div style="color:var(--red)">${run.error.slice(0, 60)}</div>` : ""}
                    </div>
                  </div>
                `)}
              </div>
            </div>
          `;
        })}
      </div>

      <div class="legend">
        <div class="legend-item">
          <div class="legend-swatch cell-success"></div> Success
        </div>
        <div class="legend-item">
          <div class="legend-swatch cell-warning"></div> Warning (heartbeat not OK)
        </div>
        <div class="legend-item">
          <div class="legend-swatch cell-failed"></div> Failed
        </div>
        <div class="legend-item">
          <div class="legend-swatch cell-running"></div> Running
        </div>
        <div class="legend-item">
          <div class="legend-swatch cell-empty"></div> No data
        </div>
      </div>

      ${this.renderTimeline(agentRuns)}

      ${this.selectedCell ? html`
        <div class="detail-panel">
          <h3>Run Detail</h3>
          <div class="detail-meta">
            <div>Type: <span>${this.selectedCell.type}</span></div>
            <div>Agent: <span>${this.getAgentName(this.selectedCell.agentId)}</span></div>
            <div>Status: <span style="color: ${
              this.selectedCell.status === "success" ? "var(--green)" :
              this.selectedCell.status === "failed" ? "var(--red)" :
              "var(--yellow)"
            }">${this.selectedCell.status}</span></div>
            <div>Duration: <span>${this.formatDuration(this.selectedCell.durationMs)}</span></div>
            <div>Exit: <span>${this.selectedCell.exitCode ?? "-"}</span></div>
            <div>Time: <span>${new Date(this.selectedCell.startedAt).toLocaleString()}</span></div>
          </div>
          ${this.selectedCell.error ? html`
            <div style="color:var(--red);font-size:11px;margin-bottom:8px">${this.selectedCell.error}</div>
          ` : ""}
          <div style="font-size:10px;color:var(--text-dim);margin-bottom:4px">PROMPT</div>
          <div class="detail-content">${this.selectedCell.promptPreview || "(empty)"}</div>
          <div style="font-size:10px;color:var(--text-dim);margin: 8px 0 4px">RESPONSE</div>
          <div class="detail-content">${this.selectedCell.responsePreview || "(empty)"}</div>
        </div>
      ` : ""}
    `;
  }

  private renderTimeline(agentRuns: Map<string, RunCell[]>) {
    // Gantt-style timeline showing duration bars for the most recent runs
    if (this.history.length === 0) return "";

    const recentRuns = this.history
      .slice(-20)
      .sort((a, b) => a.startedAt - b.startedAt);

    if (recentRuns.length === 0) return "";

    const minTime = recentRuns[0].startedAt;
    const maxTime = Math.max(...recentRuns.map((r) => r.completedAt));
    const totalSpan = maxTime - minTime || 1;

    return html`
      <div style="margin-top:16px">
        <div style="font-size:11px;color:var(--text-dim);margin-bottom:6px">
          Recent timeline (${this.formatTime(minTime)} - ${this.formatTime(maxTime)})
        </div>
        <div style="background:var(--bg-card);border:1px solid var(--border);border-radius:var(--radius);padding:12px;overflow-x:auto">
          ${this.agents.map((agent) => {
            const runs = recentRuns.filter((r) => r.agentId === agent.id);
            if (runs.length === 0) return "";
            return html`
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
                <span style="font-size:10px;min-width:100px;color:var(--text-dim)">${agent.name}</span>
                <div style="flex:1;height:12px;position:relative;background:var(--bg);border-radius:2px">
                  ${runs.map((run) => {
                    const left = ((run.startedAt - minTime) / totalSpan) * 100;
                    const width = Math.max(((run.completedAt - run.startedAt) / totalSpan) * 100, 0.5);
                    const color = run.status === "success" ? "var(--green)" :
                                  run.status === "failed" ? "var(--red)" :
                                  run.status === "warning" ? "var(--yellow)" : "var(--accent)";
                    return html`
                      <div style="position:absolute;left:${left}%;width:${width}%;height:100%;background:${color};border-radius:2px;cursor:pointer"
                           title="${run.type}: ${this.formatDuration(run.durationMs)}"
                           @click=${() => { this.selectedCell = run; }}></div>
                    `;
                  })}
                </div>
              </div>
            `;
          })}
        </div>
      </div>
    `;
  }

  private getAgentName(id: string): string {
    return this.agents.find((a) => a.id === id)?.name ?? id;
  }
}
