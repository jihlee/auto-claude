import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { gateway } from "../gateway-client.js";

interface AgentInfo {
  id: string;
  name: string;
  status: string;
  model: string;
  role: string;
  projectId?: string;
  source?: string;
  lastHeartbeat: number | null;
  lastHeartbeatResult: string | null;
  lastActivity: number | null;
  lastError: string | null;
  runCount: number;
  heartbeatCount: number;
  heartbeatEnabled: boolean;
  heartbeatInterval: number;
}

interface HealthInfo {
  status: string;
  uptime: number;
  agents: number;
  running: number;
  memoryMB: number;
}

@customElement("pulse-dashboard")
export class PulseDashboard extends LitElement {
  @state() private agents: AgentInfo[] = [];
  @state() private health: HealthInfo | null = null;
  @state() private loading = true;
  @state() private projectCount = 0;
  @state() private messageCount = 0;
  @state() private pipelineCount = 0;
  @state() private memoryCount = 0;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribers: (() => void)[] = [];

  static styles = css`
    :host { display: block; }

    h2 {
      font-family: var(--font-display);
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.03em;
      margin-bottom: 24px;
      color: var(--text);
    }

    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
      gap: 16px;
      margin-bottom: 28px;
    }

    .stat-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 20px;
      box-shadow: var(--shadow-sm);
      position: relative;
      overflow: hidden;
      transition: all var(--transition);
    }

    .stat-card::before {
      content: "";
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 3px;
      background: var(--accent);
      opacity: 0;
      transition: opacity var(--transition);
    }

    .stat-card:hover::before { opacity: 1; }

    .stat-card:hover {
      border-color: var(--accent);
      box-shadow: var(--shadow);
      transform: translateY(-1px);
    }

    .stat-label {
      font-family: var(--font-body);
      font-size: 11px;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.06em;
      font-weight: 500;
    }

    .stat-value {
      font-family: var(--font-display);
      font-size: 28px;
      font-weight: 700;
      margin-top: 6px;
      letter-spacing: -0.02em;
    }

    .stat-value.green { color: var(--green); }
    .stat-value.yellow { color: var(--yellow); }
    .stat-value.blue { color: var(--blue); }
    .stat-value.accent { color: var(--accent); }

    .agent-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
      gap: 16px;
    }

    .agent-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 20px;
      box-shadow: var(--shadow-sm);
      transition: all var(--transition);
      animation: cardEnter 0.3s ease-out backwards;
    }

    .agent-card:nth-child(1) { animation-delay: 0s; }
    .agent-card:nth-child(2) { animation-delay: 0.05s; }
    .agent-card:nth-child(3) { animation-delay: 0.1s; }
    .agent-card:nth-child(4) { animation-delay: 0.15s; }
    .agent-card:nth-child(5) { animation-delay: 0.2s; }
    .agent-card:nth-child(6) { animation-delay: 0.25s; }

    @keyframes cardEnter {
      from { opacity: 0; transform: translateY(8px); }
    }

    .agent-card:hover {
      border-color: var(--accent);
      box-shadow: var(--shadow);
      transform: translateY(-1px);
    }

    .agent-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 12px;
    }

    .agent-name {
      font-family: var(--font-display);
      font-size: 14px;
      font-weight: 600;
    }

    .source-badge {
      font-size: 10px;
      padding: 2px 8px;
      border-radius: 20px;
      background: var(--accent-subtle);
      color: var(--accent);
      border: 1px solid var(--accent);
      margin-left: 6px;
      font-weight: 600;
      letter-spacing: 0;
    }

    .status-badge {
      font-size: 10px;
      padding: 2px 8px;
      border-radius: 20px;
      font-weight: 600;
      text-transform: uppercase;
    }

    .status-idle { background: var(--green-subtle); color: var(--green); }
    .status-running { background: var(--yellow-subtle); color: var(--yellow); }
    .status-heartbeat { background: var(--accent-subtle); color: var(--accent); }
    .status-error { background: var(--red-subtle); color: var(--red); }
    .status-disabled { background: var(--bg-inset); color: var(--text-muted); }

    .agent-meta {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      font-size: 12px;
    }

    .meta-item {
      color: var(--text-muted);
    }

    .meta-item span {
      color: var(--text-secondary);
      font-weight: 500;
    }

    .heartbeat-indicator {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 12px;
      font-size: 11px;
      color: var(--text-muted);
    }

    .pulse-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--green);
      box-shadow: 0 0 8px var(--green-subtle);
      animation: pulse 2s ease-in-out infinite;
    }

    .pulse-dot.off {
      background: var(--text-muted);
      box-shadow: none;
      animation: none;
    }

    @keyframes pulse {
      0%, 100% { opacity: 0.4; transform: scale(0.8); }
      50% { opacity: 1; transform: scale(1.2); }
    }

    .empty-state {
      text-align: center;
      padding: 60px;
      color: var(--text-muted);
      font-family: var(--font-body);
      font-size: 13px;
    }

    .empty-state .big {
      font-size: 40px;
      opacity: 0.3;
      margin-bottom: 12px;
    }

    .error-msg {
      font-size: 10px;
      color: var(--red);
      margin-top: 6px;
      word-break: break-all;
    }

    .loading {
      text-align: center;
      padding: 40px;
      color: var(--text-muted);
      font-family: var(--font-body);
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchData();
    this.pollTimer = setInterval(() => this.fetchData(), 5000);

    const unsub = gateway.on("agent", () => {
      this.fetchData();
    });
    this.unsubscribers.push(unsub);

    const connUnsub = gateway.on("connection", (data: { connected: boolean }) => {
      if (data.connected) this.fetchData();
    });
    this.unsubscribers.push(connUnsub);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    if (this.pollTimer) clearInterval(this.pollTimer);
    for (const unsub of this.unsubscribers) unsub();
  }

  private async fetchData(): Promise<void> {
    if (!gateway.connected) return;
    try {
      const [status, healthData] = await Promise.all([
        gateway.request("status"),
        gateway.request("health"),
      ]);
      this.agents = status.agents ?? [];
      this.projectCount = status.projects?.length ?? 0;
      this.messageCount = status.messages ?? 0;
      this.pipelineCount = status.pipelines ?? 0;
      this.memoryCount = status.sharedMemory ?? 0;
      this.health = healthData;
      this.loading = false;
    } catch {
      // Will retry on next poll
    }
  }

  private formatTime(ts: number | null): string {
    if (!ts) return "never";
    const diff = Date.now() - ts;
    if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    return `${Math.floor(diff / 3600000)}h ago`;
  }

  render() {
    if (this.loading) {
      return html`<div class="loading">Connecting to gateway...</div>`;
    }

    const running = this.agents.filter((a) => a.status === "running" || a.status === "heartbeat").length;
    const totalRuns = this.agents.reduce((s, a) => s + a.runCount, 0);
    const totalHeartbeats = this.agents.reduce((s, a) => s + a.heartbeatCount, 0);
    const claudeAgents = this.agents.filter((a) => a.source === "claude").length;

    return html`
      <h2>Dashboard</h2>

      <div class="stats">
        <div class="stat-card">
          <div class="stat-label">Agents</div>
          <div class="stat-value accent">${this.agents.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Running</div>
          <div class="stat-value yellow">${running}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Total Runs</div>
          <div class="stat-value blue">${totalRuns}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Heartbeats</div>
          <div class="stat-value green">${totalHeartbeats}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Projects</div>
          <div class="stat-value accent">${this.projectCount}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Claude Agents</div>
          <div class="stat-value blue">${claudeAgents}</div>
        </div>
        ${this.health
          ? html`
              <div class="stat-card">
                <div class="stat-label">Uptime</div>
                <div class="stat-value accent">${Math.floor(this.health.uptime / 60)}m</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">Memory</div>
                <div class="stat-value blue">${this.health.memoryMB}MB</div>
              </div>
            `
          : ""}
      </div>

      ${this.agents.length === 0
        ? html`
            <div class="empty-state">
              <div class="big">&#9672;</div>
              <p>No agents configured yet.</p>
              <p style="margin-top:8px">Use the Agents tab to create one, or run:</p>
              <p style="margin-top:4px;color:var(--accent-light)">claude-pulse agent add --name my-agent</p>
            </div>
          `
        : html`
            <h2 style="margin-top:8px">Agents</h2>
            <div class="agent-grid">
              ${this.agents.map(
                (agent) => html`
                  <div class="agent-card">
                    <div class="agent-header">
                      <span class="agent-name">
                        ${agent.name}
                        ${agent.source === "claude" ? html`<span class="source-badge">claude</span>` : ""}
                      </span>
                      <span class="status-badge status-${agent.status}">${agent.status}</span>
                    </div>
                    <div class="agent-meta">
                      <div class="meta-item">Model: <span>${agent.model}</span></div>
                      <div class="meta-item">Role: <span>${agent.role}</span></div>
                      <div class="meta-item">ID: <span>${agent.id}</span></div>
                      <div class="meta-item">Runs: <span>${agent.runCount} / ${agent.heartbeatCount} HB</span></div>
                      <div class="meta-item">Last active: <span>${this.formatTime(agent.lastActivity)}</span></div>
                      <div class="meta-item">Last HB: <span>${this.formatTime(agent.lastHeartbeat)}</span></div>
                    </div>
                    <div class="heartbeat-indicator">
                      <span class="pulse-dot ${agent.heartbeatEnabled ? "" : "off"}"></span>
                      ${agent.heartbeatEnabled
                        ? `Heartbeat every ${agent.heartbeatInterval}m`
                        : "Heartbeat disabled"}
                    </div>
                    ${agent.lastError
                      ? html`<div class="error-msg">${agent.lastError}</div>`
                      : ""}
                    ${agent.lastHeartbeatResult && agent.lastHeartbeatResult !== "HEARTBEAT_OK"
                      ? html`<div style="margin-top:8px;font-size:11px;color:var(--text-dim);border-top:1px solid var(--border);padding-top:8px;">
                          Last: ${agent.lastHeartbeatResult.slice(0, 120)}${agent.lastHeartbeatResult.length > 120 ? "..." : ""}
                        </div>`
                      : ""}
                  </div>
                `
              )}
            </div>
          `}
    `;
  }
}
