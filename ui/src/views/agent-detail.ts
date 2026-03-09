import { LitElement, html, css } from "lit";
import { customElement, state, property } from "lit/decorators.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { marked } from "marked";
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
    cronJobs?: CronJob[];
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

interface CronJob {
  id: string;
  name: string;
  enabled: boolean;
  intervalMinutes: number;
  activeHours?: { start: number; end: number };
  taskMd: string;
  createdAt?: string;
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
  @state() private activeTab: "overview" | "source" | "runs" | "cron" = "overview";
  @state() private showRunPrompt = false;
  @state() private runOutput = "";
  @state() private running = false;
  @state() private cronJobs: CronJob[] = [];
  @state() private editingCronJobId: string | null = null;
  @state() private showCronCreateForm = false;

  static styles = css`
    :host { display: block; }

    .header {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 24px;
    }

    .back-btn {
      font-family: var(--font-body);
      font-size: 12px;
      padding: 6px 12px;
      border-radius: var(--radius-xs);
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--text-dim);
      cursor: pointer;
      transition: all var(--transition);
    }

    .back-btn:hover {
      border-color: var(--accent);
      color: var(--accent);
      background: var(--accent-subtle);
    }

    h2 {
      font-family: var(--font-display);
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.03em;
      margin: 0;
    }

    .source-badge {
      padding: 2px 8px;
      border-radius: 20px;
      background: var(--accent-subtle);
      color: var(--accent);
      font-weight: 600;
      border: 1px solid var(--accent);
      font-size: 10px;
    }

    .status-badge {
      font-size: 10px;
      padding: 2px 8px;
      border-radius: 10px;
      font-weight: 600;
      text-transform: uppercase;
    }

    .status-idle { background: var(--green-subtle); color: var(--green); }
    .status-running { background: var(--yellow-subtle); color: var(--yellow); }
    .status-heartbeat { background: var(--accent-subtle); color: var(--accent); }
    .status-error { background: var(--red-subtle); color: var(--red); }

    .tabs {
      display: flex;
      gap: 0;
      border-bottom: 1px solid var(--border);
      margin-bottom: 24px;
    }

    .tab {
      font-family: var(--font-body);
      font-size: 13px;
      padding: 10px 20px;
      border: none;
      background: none;
      color: var(--text-dim);
      cursor: pointer;
      border-bottom: 2px solid transparent;
      font-weight: 450;
      transition: all var(--transition);
    }

    .tab:hover { color: var(--text); }
    .tab.active { color: var(--accent); border-bottom-color: var(--accent); font-weight: 500; }

    .meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
      gap: 16px;
      margin-bottom: 28px;
    }

    .meta-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      padding: 16px 18px;
      transition: all var(--transition);
    }

    .meta-card:hover {
      border-color: var(--accent);
      box-shadow: var(--shadow);
    }

    .meta-label {
      font-family: var(--font-body);
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-dim);
      margin-bottom: 4px;
    }

    .meta-value {
      font-family: var(--font-display);
      font-size: 15px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }

    .meta-value.accent { color: var(--accent); }
    .meta-value.green { color: var(--green); }
    .meta-value.yellow { color: var(--yellow); }

    .source-panel {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      overflow: hidden;
    }

    .source-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 14px 18px;
      border-bottom: 1px solid var(--border);
      background: var(--bg-inset);
    }

    .source-filename {
      font-family: var(--font-mono);
      font-size: 12px;
      font-weight: 600;
      color: var(--accent);
    }

    .source-type {
      font-size: 10px;
      color: var(--text-dim);
      padding: 2px 8px;
      border-radius: var(--radius-xs);
      background: var(--bg-card);
      border: 1px solid var(--border);
    }

    .source-content {
      font-family: var(--font-mono);
      padding: 18px;
      font-size: 12px;
      line-height: 1.6;
      white-space: pre-wrap;
      overflow-x: auto;
      max-height: 600px;
      overflow-y: auto;
      color: var(--text);
      tab-size: 2;
    }

    .actions-bar {
      display: flex;
      gap: 8px;
      margin-bottom: 20px;
    }

    button {
      font-family: var(--font-body);
      font-size: 11px;
      padding: 6px 14px;
      border-radius: var(--radius-xs);
      border: 1px solid var(--border);
      background: var(--bg-card);
      color: var(--text);
      cursor: pointer;
      transition: all var(--transition);
    }

    button:hover { border-color: var(--accent); }
    button.primary { background: var(--accent); border-color: var(--accent); color: white; }
    button.primary:hover { background: var(--accent-hover); }
    button.danger { border-color: var(--red); color: var(--red); }
    button.danger:hover { background: var(--red-subtle); }

    .run-panel {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      padding: 16px;
      margin-bottom: 20px;
    }

    .run-panel h3 {
      font-family: var(--font-display);
      font-size: 13px;
      margin-bottom: 10px;
    }

    textarea {
      font-family: var(--font-mono);
      font-size: 12px;
      width: 100%;
      min-height: 60px;
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      color: var(--text);
      padding: 8px;
      resize: vertical;
      box-sizing: border-box;
    }

    textarea:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-glow);
    }

    input[type="text"], input[type="number"] {
      font-family: var(--font-body);
      font-size: 12px;
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-xs);
      color: var(--text);
      padding: 6px 8px;
      box-sizing: border-box;
    }

    input[type="text"]:focus, input[type="number"]:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-glow);
    }

    .output {
      font-family: var(--font-mono);
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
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
      font-family: var(--font-body);
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--text-dim);
      text-align: left;
      padding: 10px 14px;
      background: var(--bg-inset);
    }

    .runs-table td {
      font-family: var(--font-body);
      font-size: 13px;
      padding: 12px 14px;
      border-bottom: 1px solid var(--border-subtle);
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
      border: 1px solid var(--red);
      border-radius: var(--radius);
      background: var(--red-subtle);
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

    .markdown-body {
      font-family: var(--font-body);
      font-size: 13px;
      line-height: 1.7;
      white-space: normal;
    }

    .markdown-body h1 {
      font-size: 20px;
      font-weight: 700;
      border-bottom: 1px solid var(--border);
      padding-bottom: 8px;
      margin: 20px 0 12px;
    }

    .markdown-body h2 {
      font-size: 16px;
      font-weight: 700;
      border-bottom: 1px solid var(--border);
      padding-bottom: 6px;
      margin: 18px 0 10px;
    }

    .markdown-body h3 {
      font-size: 14px;
      font-weight: 600;
      margin: 16px 0 8px;
    }

    .markdown-body h4, .markdown-body h5, .markdown-body h6 {
      font-size: 12px;
      font-weight: 600;
      margin: 12px 0 6px;
    }

    .markdown-body p {
      margin: 0 0 10px;
    }

    .markdown-body ul, .markdown-body ol {
      margin: 0 0 10px;
      padding-left: 24px;
    }

    .markdown-body li {
      margin: 2px 0;
    }

    .markdown-body code {
      font-family: var(--font-mono);
      font-size: 11px;
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-xs);
      padding: 1px 5px;
    }

    .markdown-body pre {
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: 12px;
      overflow-x: auto;
      margin: 0 0 12px;
    }

    .markdown-body pre code {
      font-family: var(--font-mono);
      border: none;
      padding: 0;
      background: none;
      font-size: 11px;
      line-height: 1.5;
    }

    .markdown-body blockquote {
      margin: 0 0 10px;
      padding: 4px 12px;
      border-left: 3px solid var(--accent);
      color: var(--text-dim);
    }

    .markdown-body table {
      border-collapse: collapse;
      width: 100%;
      margin: 0 0 12px;
    }

    .markdown-body th, .markdown-body td {
      border: 1px solid var(--border);
      padding: 6px 10px;
      font-size: 12px;
      text-align: left;
    }

    .markdown-body th {
      background: var(--bg-inset);
      font-weight: 600;
    }

    .markdown-body hr {
      border: none;
      border-top: 1px solid var(--border);
      margin: 16px 0;
    }

    .markdown-body a {
      color: var(--accent);
      text-decoration: none;
    }

    .markdown-body a:hover {
      text-decoration: underline;
    }

    .markdown-body strong {
      font-weight: 700;
    }

    .markdown-body img {
      max-width: 100%;
    }

    .heartbeat-prompt {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      padding: 14px;
      margin-top: 16px;
    }

    .heartbeat-prompt .label {
      font-family: var(--font-body);
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-dim);
      margin-bottom: 6px;
    }

    .heartbeat-prompt .content {
      font-size: 12px;
      color: var(--text);
      white-space: pre-wrap;
      line-height: 1.5;
    }

    /* ── Cron Jobs ── */

    .cron-toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 16px;
    }

    .cron-toolbar h3 {
      font-size: 14px;
      font-weight: 600;
      margin: 0;
    }

    .cron-list { display: flex; flex-direction: column; gap: 8px; }

    .cron-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      padding: 14px;
      transition: all var(--transition);
    }

    .cron-card:hover {
      border-color: var(--accent);
      box-shadow: var(--shadow);
    }

    .cron-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .cron-header-left {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .cron-name {
      font-family: var(--font-display);
      font-size: 13px;
      font-weight: 600;
    }

    .cron-actions {
      display: flex;
      gap: 6px;
      align-items: center;
    }

    .cron-meta {
      display: flex;
      align-items: center;
      gap: 12px;
      font-size: 11px;
      color: var(--text-dim);
      margin-top: 6px;
    }

    .cron-badge {
      font-size: 10px;
      padding: 2px 6px;
      border-radius: 20px;
    }

    .cron-enabled { background: var(--green-subtle); color: var(--green); }
    .cron-disabled { background: var(--bg-inset); color: var(--text-muted); }

    .cron-edit {
      margin-top: 12px;
      padding-top: 12px;
      border-top: 1px solid var(--border);
    }

    .cron-edit .form-row {
      display: flex;
      gap: 12px;
      margin-bottom: 10px;
      align-items: center;
    }

    .cron-edit .form-row label {
      font-size: 11px;
      color: var(--text-dim);
      min-width: 80px;
    }

    .cron-edit .form-row input[type="text"],
    .cron-edit .form-row input[type="number"] {
      flex: 1;
      max-width: 300px;
    }

    .cron-edit .form-actions {
      display: flex;
      gap: 8px;
      margin-top: 12px;
    }

    .task-md-editor {
      width: 100%;
      min-height: 200px;
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 1.5;
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      color: var(--text);
      padding: 12px;
      resize: vertical;
      box-sizing: border-box;
      tab-size: 2;
    }

    .task-md-editor:focus {
      outline: none;
      border-color: var(--accent);
    }

    .cron-create-form {
      background: var(--bg-card);
      border: 1px solid var(--accent);
      border-radius: var(--radius);
      padding: 16px;
      margin-bottom: 16px;
    }

    .cron-create-form h4 {
      font-size: 13px;
      font-weight: 600;
      margin: 0 0 12px;
    }

    .toggle-switch {
      position: relative;
      display: inline-block;
      width: 32px;
      height: 18px;
      cursor: pointer;
    }

    .toggle-switch input {
      opacity: 0;
      width: 0;
      height: 0;
    }

    .toggle-slider {
      position: absolute;
      inset: 0;
      background: var(--border);
      border-radius: 9px;
      transition: background var(--transition-slow);
    }

    .toggle-slider::before {
      content: "";
      position: absolute;
      width: 14px;
      height: 14px;
      left: 2px;
      bottom: 2px;
      background: white;
      border-radius: 50%;
      transition: transform var(--transition-slow);
    }

    .toggle-switch input:checked + .toggle-slider {
      background: var(--accent);
    }

    .toggle-switch input:checked + .toggle-slider::before {
      transform: translateX(14px);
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
      const [agent, sourceData, runs, cronJobs] = await Promise.all([
        gateway.request("agents.get", { agentId: this.agentId }),
        gateway.request("agents.sourceContent", { agentId: this.agentId }),
        gateway.request("heartbeat.history", { agentId: this.agentId, limit: 50 }),
        gateway.request("agents.cronJobs.list", { agentId: this.agentId }),
      ]);
      this.agent = agent;
      this.sourceContent = sourceData.content;
      this.sourceType = sourceData.type;
      this.sourceFile = sourceData.sourceFile ?? "";
      this.runs = runs;
      this.cronJobs = cronJobs;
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

    // Listen for streaming output and completion via events
    const cleanups: Array<() => void> = [];

    const onOutput = gateway.on("agent", (payload: any) => {
      if (payload.agentId !== this.agentId) return;
      if (payload.type === "agent:run:output") {
        this.runOutput = payload.data?.buffer || this.runOutput;
        this.requestUpdate();
      } else if (payload.type === "agent:run:complete") {
        const log = payload.data;
        this.runOutput = log?.response || "(no output)";
        if (log?.error) {
          this.runOutput += `\n\nError: ${log.error}`;
        }
        this.running = false;
        cleanups.forEach((fn) => fn());
        this.fetchAgent();
        this.requestUpdate();
      } else if (payload.type === "agent:run:error") {
        this.runOutput = `Error: ${payload.data?.error || "Unknown error"}`;
        this.running = false;
        cleanups.forEach((fn) => fn());
        this.fetchAgent();
        this.requestUpdate();
      }
    });
    cleanups.push(onOutput);

    try {
      await gateway.request("agents.run", {
        agentId: this.agentId,
        prompt,
      });
    } catch (err) {
      this.runOutput = `Error: ${err instanceof Error ? err.message : String(err)}`;
      this.running = false;
      cleanups.forEach((fn) => fn());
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

  // ── Cron Job Methods ──

  private async createCronJob(e: Event): Promise<void> {
    e.preventDefault();
    const form = this.shadowRoot!.querySelector(".cron-create-form") as HTMLElement;
    const nameInput = form.querySelector<HTMLInputElement>('input[name="cron-name"]');
    const intervalInput = form.querySelector<HTMLInputElement>('input[name="cron-interval"]');
    const taskMdInput = form.querySelector<HTMLTextAreaElement>('textarea[name="cron-taskmd"]');

    const name = nameInput?.value.trim() ?? "";
    const intervalMinutes = parseInt(intervalInput?.value ?? "30", 10) || 30;
    const taskMd = taskMdInput?.value ?? "";

    if (!name) return;

    try {
      await gateway.request("agents.cronJobs.create", {
        agentId: this.agentId,
        name,
        intervalMinutes,
        taskMd,
      });
      this.showCronCreateForm = false;
      await this.fetchAgent();
    } catch (err) {
      console.error("Failed to create cron job:", err);
    }
  }

  private async updateCronJob(cronJobId: string, updates: Partial<CronJob>): Promise<void> {
    try {
      await gateway.request("agents.cronJobs.update", {
        agentId: this.agentId,
        cronJobId,
        ...updates,
      });
      this.editingCronJobId = null;
      await this.fetchAgent();
    } catch (err) {
      console.error("Failed to update cron job:", err);
    }
  }

  private async removeCronJob(cronJobId: string): Promise<void> {
    try {
      await gateway.request("agents.cronJobs.remove", {
        agentId: this.agentId,
        cronJobId,
      });
      await this.fetchAgent();
    } catch (err) {
      console.error("Failed to remove cron job:", err);
    }
  }

  private async triggerCronJob(cronJobId: string): Promise<void> {
    try {
      await gateway.request("agents.cronJobs.trigger", {
        agentId: this.agentId,
        cronJobId,
      });
      await this.fetchAgent();
    } catch (err) {
      console.error("Failed to trigger cron job:", err);
    }
  }

  private async toggleCronJobEnabled(cronJob: CronJob): Promise<void> {
    await this.updateCronJob(cronJob.id, { enabled: !cronJob.enabled });
  }

  private saveCronJobEdit(cronJobId: string): void {
    const card = this.shadowRoot!.querySelector(`[data-cron-id="${cronJobId}"]`) as HTMLElement;
    if (!card) return;

    const nameInput = card.querySelector<HTMLInputElement>('input[name="edit-name"]');
    const intervalInput = card.querySelector<HTMLInputElement>('input[name="edit-interval"]');
    const taskMdInput = card.querySelector<HTMLTextAreaElement>('textarea[name="edit-taskmd"]');

    const updates: Partial<CronJob> = {};
    if (nameInput) updates.name = nameInput.value.trim();
    if (intervalInput) updates.intervalMinutes = parseInt(intervalInput.value, 10) || 30;
    if (taskMdInput) updates.taskMd = taskMdInput.value;

    this.updateCronJob(cronJobId, updates);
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
        <button class="tab ${this.activeTab === "cron" ? "active" : ""}" @click=${() => (this.activeTab = "cron")}>
          Cron Jobs (${this.cronJobs.length})
        </button>
        <button class="tab ${this.activeTab === "runs" ? "active" : ""}" @click=${() => (this.activeTab = "runs")}>
          Runs (${this.runs.length})
        </button>
      </div>

      ${this.activeTab === "overview" ? this.renderOverview() : ""}
      ${this.activeTab === "source" ? this.renderSource() : ""}
      ${this.activeTab === "cron" ? this.renderCronJobs() : ""}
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
          <div class="meta-label">Cron Jobs</div>
          <div class="meta-value accent">${this.cronJobs.length}</div>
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

  private renderMarkdown(content: string): string {
    if (!content) return "<p>(no content)</p>";
    try {
      return marked.parse(content, { async: false }) as string;
    } catch {
      return content;
    }
  }

  private renderSource() {
    const a = this.agent!;
    const isMarkdown = this.sourceType === "file";

    return html`
      <div class="source-panel">
        <div class="source-header">
          <span class="source-filename">
            ${a.config.source === "claude" && this.sourceFile
              ? `~/.claude/agents/${this.sourceFile}`
              : "System Prompt"}
          </span>
          <span class="source-type">
            ${this.sourceType === "file" ? "Markdown" : "Stored prompt"}
          </span>
        </div>
        ${isMarkdown
          ? html`<div class="source-content markdown-body">${unsafeHTML(this.renderMarkdown(this.sourceContent))}</div>`
          : html`<div class="source-content">${this.sourceContent || "(no content)"}</div>`}
      </div>
    `;
  }

  private renderCronJobs() {
    return html`
      <div class="cron-toolbar">
        <h3>Scheduled Cron Jobs</h3>
        <button class="primary" @click=${() => (this.showCronCreateForm = !this.showCronCreateForm)}>
          ${this.showCronCreateForm ? "Cancel" : "+ New Cron Job"}
        </button>
      </div>

      ${this.showCronCreateForm ? this.renderCronCreateForm() : ""}

      ${this.cronJobs.length === 0 && !this.showCronCreateForm
        ? html`<div class="empty">No cron jobs configured. Click "+ New Cron Job" to create one.</div>`
        : ""}

      <div class="cron-list">
        ${this.cronJobs.map((cj) => this.renderCronCard(cj))}
      </div>
    `;
  }

  private renderCronCreateForm() {
    return html`
      <div class="cron-create-form">
        <h4>Create New Cron Job</h4>
        <div class="cron-edit">
          <div class="form-row">
            <label>Name</label>
            <input type="text" name="cron-name" placeholder="e.g., Code Review Sweep" style="flex:1;max-width:300px" />
          </div>
          <div class="form-row">
            <label>Interval (min)</label>
            <input type="number" name="cron-interval" value="30" min="1" style="width:80px" />
          </div>
          <div class="form-row" style="align-items:flex-start">
            <label style="padding-top:8px">Task (md)</label>
            <textarea name="cron-taskmd" class="task-md-editor" placeholder="Describe the task in markdown. This prompt will be sent to the agent on each run."></textarea>
          </div>
          <div class="form-actions">
            <button class="primary" @click=${(e: Event) => this.createCronJob(e)}>Create</button>
            <button @click=${() => (this.showCronCreateForm = false)}>Cancel</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderCronCard(cj: CronJob) {
    const isEditing = this.editingCronJobId === cj.id;

    return html`
      <div class="cron-card" data-cron-id="${cj.id}">
        <div class="cron-header">
          <div class="cron-header-left">
            <span class="cron-name">${cj.name}</span>
            <span class="cron-badge ${cj.enabled ? "cron-enabled" : "cron-disabled"}">
              ${cj.enabled ? "enabled" : "disabled"}
            </span>
          </div>
          <div class="cron-actions">
            <button @click=${() => this.triggerCronJob(cj.id)} title="Trigger now">Run</button>
            <button @click=${() => (this.editingCronJobId = isEditing ? null : cj.id)}>
              ${isEditing ? "Close" : "Edit"}
            </button>
            <label class="toggle-switch" title="${cj.enabled ? "Disable" : "Enable"}">
              <input type="checkbox" .checked=${cj.enabled} @change=${() => this.toggleCronJobEnabled(cj)} />
              <span class="toggle-slider"></span>
            </label>
            <button class="danger" @click=${() => this.removeCronJob(cj.id)} title="Delete">Del</button>
          </div>
        </div>
        <div class="cron-meta">
          <span>Every ${cj.intervalMinutes}m</span>
          ${cj.activeHours ? html`<span>Active ${cj.activeHours.start}:00-${cj.activeHours.end}:00</span>` : ""}
          ${cj.createdAt ? html`<span>Created ${new Date(cj.createdAt).toLocaleDateString()}</span>` : ""}
          ${cj.taskMd ? html`<span>${cj.taskMd.length} chars</span>` : html`<span style="color:var(--yellow)">No task defined</span>`}
        </div>

        ${isEditing ? html`
          <div class="cron-edit">
            <div class="form-row">
              <label>Name</label>
              <input type="text" name="edit-name" .value=${cj.name} />
            </div>
            <div class="form-row">
              <label>Interval (min)</label>
              <input type="number" name="edit-interval" .value=${String(cj.intervalMinutes)} min="1" style="width:80px" />
            </div>
            <div class="form-row" style="align-items:flex-start">
              <label style="padding-top:8px">Task (md)</label>
              <textarea name="edit-taskmd" class="task-md-editor">${cj.taskMd}</textarea>
            </div>
            <div class="form-actions">
              <button class="primary" @click=${() => this.saveCronJobEdit(cj.id)}>Save</button>
              <button @click=${() => (this.editingCronJobId = null)}>Cancel</button>
            </div>
          </div>
        ` : ""}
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
