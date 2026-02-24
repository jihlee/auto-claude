import { LitElement, html, css } from "lit";
import { customElement, state, property } from "lit/decorators.js";
import { gateway } from "../gateway-client.js";

interface AgentDetail {
  config: {
    id: string;
    name: string;
    model: string;
    role: string;
    projectId?: string;
    capabilities: string[];
    systemPrompt?: string;
    source: string;
    sourceFile?: string;
    heartbeat: { enabled: boolean; intervalMinutes: number; prompt: string };
    maxConcurrent: number;
    timeoutMs: number;
    createdAt?: string;
  };
  status: string;
  lastHeartbeat: number | null;
  lastHeartbeatResult: string | null;
  lastActivity: number | null;
  lastError: string | null;
  runCount: number;
  heartbeatCount: number;
}

interface RunLog {
  id: string;
  agentId: string;
  type: string;
  status: string;
  startedAt: number;
  completedAt: number;
  durationMs: number;
  exitCode: number;
  error?: string;
  promptPreview: string;
  responsePreview: string;
}

@customElement("pulse-agent-detail")
export class PulseAgentDetail extends LitElement {
  @property({ type: String }) agentId = "";
  @state() private agent: AgentDetail | null = null;
  @state() private sourceContent = "";
  @state() private sourceType = "";
  @state() private sourceFile = "";
  @state() private runs: RunLog[] = [];
  @state() private loading = true;
  @state() private activeTab: "overview" | "source" | "runs" = "overview";
  @state() private showRunPrompt = false;
  @state() private runOutput = "";
  @state() private running = false;

  static styles = css`
    :host { display: block; }

    .header {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 24px;
    }

    .back-btn {
      font-family: inherit;
      font-size: 12px;
      padding: 6px 12px;
      border-radius: var(--radius);
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--text-dim);
      cursor: pointer;
      transition: all 0.15s;
    }

    .back-btn:hover { border-color: var(--accent); color: var(--text); }

    h2 {
      font-size: 18px;
      font-weight: 700;
      margin: 0;
    }

    .source-badge {
      font-size: 9px;
      padding: 2px 6px;
      border-radius: 3px;
      background: var(--accent);
      color: white;
    }

    .status-badge {
      font-size: 10px;
      padding: 2px 8px;
      border-radius: 10px;
      font-weight: 600;
      text-transform: uppercase;
    }

    .status-idle { background: rgba(0,210,160,0.15); color: var(--green); }
    .status-running { background: rgba(255,192,72,0.15); color: var(--yellow); }
    .status-heartbeat { background: rgba(108,92,231,0.15); color: var(--accent-light); }
    .status-error { background: rgba(255,82,82,0.15); color: var(--red); }

    .tabs {
      display: flex;
      gap: 0;
      border-bottom: 1px solid var(--border);
      margin-bottom: 20px;
    }

    .tab {
      font-family: inherit;
      font-size: 12px;
      padding: 10px 20px;
      border: none;
      background: none;
      color: var(--text-dim);
      cursor: pointer;
      border-bottom: 2px solid transparent;
      transition: all 0.15s;
    }

    .tab:hover { color: var(--text); }
    .tab.active { color: var(--accent-light); border-bottom-color: var(--accent-light); }

    .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
      gap: 12px;
      margin-bottom: 24px;
    }

    .meta-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 14px;
    }

    .meta-label {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 1px;
      color: var(--text-dim);
      margin-bottom: 4px;
    }

    .meta-value {
      font-size: 14px;
      font-weight: 600;
    }

    .meta-value.accent { color: var(--accent-light); }
    .meta-value.green { color: var(--green); }
    .meta-value.yellow { color: var(--yellow); }

    .source-panel {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      overflow: hidden;
    }

    .source-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px 16px;
      border-bottom: 1px solid var(--border);
      background: var(--bg);
    }

    .source-filename {
      font-size: 12px;
      font-weight: 600;
      color: var(--accent-light);
    }

    .source-type {
      font-size: 10px;
      color: var(--text-dim);
      padding: 2px 8px;
      border-radius: 4px;
      background: var(--bg-card);
      border: 1px solid var(--border);
    }

    .source-content {
      padding: 16px;
      font-size: 12px;
      line-height: 1.6;
      white-space: pre-wrap;
      overflow-x: auto;
      max-height: 600px;
      overflow-y: auto;
      color: var(--text);
      font-family: 'SF Mono', 'Fira Code', 'JetBrains Mono', monospace;
      tab-size: 2;
    }

    .actions-bar {
      display: flex;
      gap: 8px;
      margin-bottom: 20px;
    }

    button {
      font-family: inherit;
      font-size: 11px;
      padding: 6px 14px;
      border-radius: var(--radius);
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--text);
      cursor: pointer;
      transition: all 0.15s;
    }

    button:hover { border-color: var(--accent); }
    button.primary { background: var(--accent); border-color: var(--accent); color: white; }
    button.primary:hover { background: var(--accent-light); }
    button.danger { border-color: var(--red); color: var(--red); }
    button.danger:hover { background: rgba(255,82,82,0.1); }

    .run-panel {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
      margin-bottom: 20px;
    }

    .run-panel h3 {
      font-size: 13px;
      margin-bottom: 10px;
    }

    textarea {
      font-family: inherit;
      font-size: 12px;
      width: 100%;
      min-height: 60px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 4px;
      color: var(--text);
      padding: 8px;
      resize: vertical;
      box-sizing: border-box;
    }

    textarea:focus { outline: none; border-color: var(--accent); }

    .output {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 12px;
      margin-top: 10px;
      font-size: 11px;
      max-height: 300px;
      overflow-y: auto;
      white-space: pre-wrap;
      color: var(--text-dim);
    }

    .runs-table {
      width: 100%;
      border-collapse: collapse;
    }

    .runs-table th {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 1px;
      color: var(--text-dim);
      text-align: left;
      padding: 8px 12px;
      border-bottom: 1px solid var(--border);
    }

    .runs-table td {
      font-size: 12px;
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }

    .runs-table tr:hover td {
      background: var(--bg-hover);
    }

    .run-status {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      margin-right: 6px;
    }

    .run-success { background: var(--green); }
    .run-failed { background: var(--red); }
    .run-warning { background: var(--yellow); }

    .error-box {
      background: rgba(255,82,82,0.1);
      border: 1px solid var(--red);
      border-radius: var(--radius);
      padding: 12px;
      margin-bottom: 16px;
      font-size: 12px;
      color: var(--red);
    }

    .loading {
      text-align: center;
      padding: 40px;
      color: var(--text-dim);
    }

    .empty {
      text-align: center;
      padding: 40px;
      color: var(--text-dim);
      font-size: 12px;
    }

    .heartbeat-prompt {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 14px;
      margin-top: 16px;
    }

    .heartbeat-prompt .label {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 1px;
      color: var(--text-dim);
      margin-bottom: 6px;
    }

    .heartbeat-prompt .content {
      font-size: 12px;
      color: var(--text);
      white-space: pre-wrap;
      line-height: 1.5;
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchAgent();
    gateway.on("agent", () => this.fetchAgent());
  }

  updated(changed: Map<string, unknown>): void {
    if (changed.has("agentId") && this.agentId) {
      this.loading = true;
      this.fetchAgent();
    }
  }

  private async fetchAgent(): Promise<void> {
    if (!gateway.connected || !this.agentId) return;
    try {
      const [agent, sourceData, runs] = await Promise.all([
        gateway.request("agents.get", { agentId: this.agentId }),
        gateway.request("agents.sourceContent", { agentId: this.agentId }),
        gateway.request("heartbeat.history", { agentId: this.agentId, limit: 50 }),
      ]);
      this.agent = agent;
      this.sourceContent = sourceData.content;
      this.sourceType = sourceData.type;
      this.sourceFile = sourceData.sourceFile ?? "";
      this.runs = runs;
      this.loading = false;
    } catch (err) {
      console.error("Failed to fetch agent:", err);
      this.loading = false;
    }
  }

  private goBack(): void {
    this.dispatchEvent(new CustomEvent("navigate", { detail: "agents", bubbles: true, composed: true }));
  }

  private async triggerHeartbeat(): Promise<void> {
    try {
      await gateway.request("heartbeat.trigger", { agentId: this.agentId });
    } catch (err) {
      console.error("Heartbeat trigger failed:", err);
    }
  }

  private async abortAgent(): Promise<void> {
    try {
      await gateway.request("agents.abort", { agentId: this.agentId });
    } catch {
      // ignore
    }
  }

  private async runPrompt(): Promise<void> {
    const textarea = this.shadowRoot!.querySelector(".run-panel textarea") as HTMLTextAreaElement;
    const prompt = textarea.value.trim();
    if (!prompt || this.running) return;

    this.running = true;
    this.runOutput = "Running...\n";

    try {
      const result = await gateway.request("agents.run", {
        agentId: this.agentId,
        prompt,
      });
      this.runOutput = result.response || "(no output)";
      if (result.error) {
        this.runOutput += `\n\nError: ${result.error}`;
      }
    } catch (err) {
      this.runOutput = `Error: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.running = false;
      this.fetchAgent();
    }
  }

  private formatTime(ts: number | null): string {
    if (!ts) return "never";
    const diff = Date.now() - ts;
    if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    return `${Math.floor(diff / 3600000)}h ago`;
  }

  private formatDuration(ms: number): string {
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    return `${(ms / 60000).toFixed(1)}m`;
  }

  private formatDate(ts: number): string {
    return new Date(ts).toLocaleString();
  }

  render() {
    if (this.loading) {
      return html`<div class="loading">Loading agent...</div>`;
    }

    if (!this.agent) {
      return html`
        <div class="header">
          <button class="back-btn" @click=${this.goBack}>&larr; Back</button>
          <h2>Agent not found</h2>
        </div>
      `;
    }

    const a = this.agent;

    return html`
      <div class="header">
        <button class="back-btn" @click=${this.goBack}>&larr; Back</button>
        <h2>${a.config.name}</h2>
        ${a.config.source === "claude" ? html`<span class="source-badge">claude</span>` : ""}
        <span class="status-badge status-${a.status}">${a.status}</span>
      </div>

      <div class="actions-bar">
        <button class="primary" @click=${() => (this.showRunPrompt = !this.showRunPrompt)}>
          ${this.showRunPrompt ? "Hide Prompt" : "Run Prompt"}
        </button>
        <button @click=${this.triggerHeartbeat}>Trigger Heartbeat</button>
        ${a.status === "running"
          ? html`<button class="danger" @click=${this.abortAgent}>Abort</button>`
          : ""}
      </div>

      ${this.showRunPrompt
        ? html`
            <div class="run-panel">
              <h3>Run prompt on ${a.config.name}</h3>
              <textarea placeholder="Enter a prompt for Claude Code CLI..."></textarea>
              <div style="margin-top:8px;display:flex;gap:8px">
                <button class="primary" @click=${this.runPrompt} ?disabled=${this.running}>
                  ${this.running ? "Running..." : "Run"}
                </button>
              </div>
              ${this.runOutput ? html`<div class="output">${this.runOutput}</div>` : ""}
            </div>
          `
        : ""}

      ${a.lastError
        ? html`<div class="error-box">Last error: ${a.lastError}</div>`
        : ""}

      <div class="tabs">
        <button class="tab ${this.activeTab === "overview" ? "active" : ""}" @click=${() => (this.activeTab = "overview")}>Overview</button>
        <button class="tab ${this.activeTab === "source" ? "active" : ""}" @click=${() => (this.activeTab = "source")}>
          Source ${a.config.source === "claude" ? ".md" : "Prompt"}
        </button>
        <button class="tab ${this.activeTab === "runs" ? "active" : ""}" @click=${() => (this.activeTab = "runs")}>
          Runs (${this.runs.length})
        </button>
      </div>

      ${this.activeTab === "overview" ? this.renderOverview() : ""}
      ${this.activeTab === "source" ? this.renderSource() : ""}
      ${this.activeTab === "runs" ? this.renderRuns() : ""}
    `;
  }

  private renderOverview() {
    const a = this.agent!;
    return html`
      <div class="meta-grid">
        <div class="meta-card">
          <div class="meta-label">ID</div>
          <div class="meta-value" style="font-size:11px;word-break:break-all">${a.config.id}</div>
        </div>
        <div class="meta-card">
          <div class="meta-label">Model</div>
          <div class="meta-value accent">${a.config.model}</div>
        </div>
        <div class="meta-card">
          <div class="meta-label">Role</div>
          <div class="meta-value">${a.config.role}</div>
        </div>
        <div class="meta-card">
          <div class="meta-label">Source</div>
          <div class="meta-value">${a.config.source}${a.config.sourceFile ? ` (${a.config.sourceFile})` : ""}</div>
        </div>
        <div class="meta-card">
          <div class="meta-label">Total Runs</div>
          <div class="meta-value green">${a.runCount}</div>
        </div>
        <div class="meta-card">
          <div class="meta-label">Heartbeats</div>
          <div class="meta-value yellow">${a.heartbeatCount}</div>
        </div>
        <div class="meta-card">
          <div class="meta-label">Last Activity</div>
          <div class="meta-value">${this.formatTime(a.lastActivity)}</div>
        </div>
        <div class="meta-card">
          <div class="meta-label">Last Heartbeat</div>
          <div class="meta-value">${this.formatTime(a.lastHeartbeat)}</div>
        </div>
        <div class="meta-card">
          <div class="meta-label">Heartbeat</div>
          <div class="meta-value">${a.config.heartbeat.enabled ? `Every ${a.config.heartbeat.intervalMinutes}m` : "Disabled"}</div>
        </div>
        <div class="meta-card">
          <div class="meta-label">Timeout</div>
          <div class="meta-value">${(a.config.timeoutMs / 1000).toFixed(0)}s</div>
        </div>
        <div class="meta-card">
          <div class="meta-label">Max Concurrent</div>
          <div class="meta-value">${a.config.maxConcurrent}</div>
        </div>
        ${a.config.createdAt
          ? html`
              <div class="meta-card">
                <div class="meta-label">Created</div>
                <div class="meta-value" style="font-size:11px">${new Date(a.config.createdAt).toLocaleDateString()}</div>
              </div>
            `
          : ""}
      </div>

      ${a.config.heartbeat.enabled
        ? html`
            <div class="heartbeat-prompt">
              <div class="label">Heartbeat Prompt</div>
              <div class="content">${a.config.heartbeat.prompt}</div>
            </div>
          `
        : ""}

      ${a.lastHeartbeatResult && a.lastHeartbeatResult !== "HEARTBEAT_OK"
        ? html`
            <div style="margin-top:16px">
              <div style="font-size:10px;text-transform:uppercase;letter-spacing:1px;color:var(--text-dim);margin-bottom:6px">Last Heartbeat Result</div>
              <div class="output">${a.lastHeartbeatResult}</div>
            </div>
          `
        : ""}
    `;
  }

  private renderSource() {
    const a = this.agent!;
    return html`
      <div class="source-panel">
        <div class="source-header">
          <span class="source-filename">
            ${a.config.source === "claude" && this.sourceFile
              ? `~/.claude/agents/${this.sourceFile}`
              : "System Prompt"}
          </span>
          <span class="source-type">
            ${this.sourceType === "file" ? "Raw .md file" : "Stored prompt"}
          </span>
        </div>
        <div class="source-content">${this.sourceContent || "(no content)"}</div>
      </div>
    `;
  }

  private renderRuns() {
    if (this.runs.length === 0) {
      return html`<div class="empty">No runs recorded yet.</div>`;
    }

    return html`
      <table class="runs-table">
        <thead>
          <tr>
            <th>Status</th>
            <th>Type</th>
            <th>Started</th>
            <th>Duration</th>
            <th>Prompt</th>
            <th>Response</th>
          </tr>
        </thead>
        <tbody>
          ${this.runs.map(
            (r) => html`
              <tr>
                <td>
                  <span class="run-status run-${r.status}"></span>
                  ${r.status}
                </td>
                <td>${r.type}</td>
                <td style="font-size:11px">${this.formatDate(r.startedAt)}</td>
                <td>${this.formatDuration(r.durationMs)}</td>
                <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${r.promptPreview}">
                  ${r.promptPreview}
                </td>
                <td style="max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${r.responsePreview}">
                  ${r.responsePreview}
                </td>
              </tr>
            `
          )}
        </tbody>
      </table>
    `;
  }
}
