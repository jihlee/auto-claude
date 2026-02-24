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
  source: string;
  sourceFile?: string;
  heartbeat: { enabled: boolean; intervalMinutes: number };
  lastHeartbeat: number | null;
  lastActivity: number | null;
  lastError: string | null;
  runCount: number;
  heartbeatCount: number;
  createdAt: string;
}

@customElement("pulse-agents")
export class PulseAgents extends LitElement {
  @state() private agents: AgentInfo[] = [];
  @state() private showCreateForm = false;
  @state() private showRunPrompt: string | null = null;
  @state() private runOutput = "";
  @state() private running = false;

  static styles = css`
    :host { display: block; }

    h2 {
      font-size: 18px;
      font-weight: 700;
      margin-bottom: 20px;
    }

    .toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 16px;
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

    .form {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
      margin-bottom: 16px;
    }

    .form-row {
      display: flex;
      gap: 12px;
      margin-bottom: 10px;
      align-items: center;
    }

    .form-row label {
      font-size: 11px;
      color: var(--text-dim);
      min-width: 80px;
    }

    input, select {
      font-family: inherit;
      font-size: 12px;
      padding: 6px 10px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 4px;
      color: var(--text);
      flex: 1;
    }

    input:focus, select:focus {
      outline: none;
      border-color: var(--accent);
    }

    table {
      width: 100%;
      border-collapse: collapse;
    }

    th {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 1px;
      color: var(--text-dim);
      text-align: left;
      padding: 8px 12px;
      border-bottom: 1px solid var(--border);
    }

    td {
      font-size: 12px;
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }

    tr:hover td {
      background: var(--bg-hover);
    }

    .status-dot {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      margin-right: 6px;
    }

    .dot-idle { background: var(--green); }
    .dot-running { background: var(--yellow); }
    .dot-heartbeat { background: var(--accent-light); }
    .dot-error { background: var(--red); }

    .source-badge {
      font-size: 9px;
      padding: 1px 5px;
      border-radius: 3px;
      background: var(--accent);
      color: white;
      margin-left: 4px;
    }

    .actions {
      display: flex;
      gap: 4px;
    }

    .actions button {
      padding: 4px 8px;
      font-size: 10px;
    }

    .run-panel {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 16px;
      margin-top: 16px;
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

    .empty {
      text-align: center;
      padding: 40px;
      color: var(--text-dim);
      font-size: 12px;
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchAgents();
    gateway.on("agent", () => this.fetchAgents());
  }

  private async fetchAgents(): Promise<void> {
    if (!gateway.connected) return;
    try {
      this.agents = await gateway.request("agents.list");
    } catch {
      // retry later
    }
  }

  private async createAgent(e: Event): Promise<void> {
    e.preventDefault();
    const form = this.shadowRoot!.querySelector("form") as HTMLFormElement;
    const data = new FormData(form);
    const name = data.get("name") as string;
    const model = data.get("model") as string;
    const role = data.get("role") as string;
    const interval = parseInt(data.get("interval") as string) || 30;

    if (!name.trim()) return;

    try {
      await gateway.request("agents.create", {
        name: name.trim(),
        model,
        role,
        heartbeat: { enabled: true, intervalMinutes: interval },
      });
      this.showCreateForm = false;
      this.fetchAgents();
    } catch (err) {
      console.error("Create failed:", err);
    }
  }

  private async removeAgent(id: string): Promise<void> {
    if (!confirm("Remove this agent?")) return;
    try {
      await gateway.request("agents.remove", { agentId: id });
      this.fetchAgents();
    } catch (err) {
      console.error("Remove failed:", err);
    }
  }

  private async triggerHeartbeat(id: string): Promise<void> {
    try {
      await gateway.request("heartbeat.trigger", { agentId: id });
    } catch (err) {
      console.error("Heartbeat trigger failed:", err);
    }
  }

  private async runPrompt(): Promise<void> {
    const textarea = this.shadowRoot!.querySelector(".run-panel textarea") as HTMLTextAreaElement;
    const prompt = textarea.value.trim();
    if (!prompt || !this.showRunPrompt || this.running) return;

    this.running = true;
    this.runOutput = "Running...\n";

    try {
      const result = await gateway.request("agents.run", {
        agentId: this.showRunPrompt,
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
      this.fetchAgents();
    }
  }

  private navigateToAgent(agentId: string): void {
    this.dispatchEvent(new CustomEvent("navigate", {
      detail: { view: "agent-detail", param: agentId },
      bubbles: true,
      composed: true,
    }));
  }

  private async abortAgent(id: string): Promise<void> {
    try {
      await gateway.request("agents.abort", { agentId: id });
    } catch {
      // ignore
    }
  }

  render() {
    return html`
      <div class="toolbar">
        <h2>Agents</h2>
        <button class="primary" @click=${() => (this.showCreateForm = !this.showCreateForm)}>
          ${this.showCreateForm ? "Cancel" : "+ New Agent"}
        </button>
      </div>

      ${this.showCreateForm
        ? html`
            <form class="form" @submit=${this.createAgent}>
              <div class="form-row">
                <label>Name</label>
                <input name="name" placeholder="my-agent" required />
              </div>
              <div class="form-row">
                <label>Model</label>
                <select name="model">
                  <option value="sonnet">Sonnet</option>
                  <option value="opus">Opus</option>
                  <option value="haiku">Haiku</option>
                </select>
              </div>
              <div class="form-row">
                <label>Role</label>
                <select name="role">
                  <option value="custom">Custom</option>
                  <option value="coordinator">Coordinator</option>
                  <option value="executor">Executor</option>
                  <option value="researcher">Researcher</option>
                  <option value="reviewer">Reviewer</option>
                  <option value="writer">Writer</option>
                  <option value="monitor">Monitor</option>
                </select>
              </div>
              <div class="form-row">
                <label>Heartbeat</label>
                <input name="interval" type="number" value="30" min="1" style="width:60px;flex:none" />
                <span style="font-size:11px;color:var(--text-dim)">minutes</span>
              </div>
              <div class="form-row" style="justify-content:flex-end">
                <button type="submit" class="primary">Create Agent</button>
              </div>
            </form>
          `
        : ""}

      ${this.agents.length === 0
        ? html`<div class="empty">No agents yet. Click "+ New Agent" to create one, or sync from ~/.claude/agents via the Projects page.</div>`
        : html`
            <table>
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Name</th>
                  <th>Source</th>
                  <th>Role</th>
                  <th>Model</th>
                  <th>Heartbeat</th>
                  <th>Runs</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${this.agents.map(
                  (a) => html`
                    <tr>
                      <td>
                        <span class="status-dot dot-${a.status}"></span>
                        ${a.status}
                      </td>
                      <td>
                        <strong style="cursor:pointer;color:var(--accent-light)" @click=${() => this.navigateToAgent(a.id)}>${a.name}</strong>
                        <span style="color:var(--text-dim);font-size:10px">${a.id}</span>
                      </td>
                      <td>
                        ${a.source === "claude"
                          ? html`<span class="source-badge">claude</span>`
                          : html`<span style="font-size:10px;color:var(--text-dim)">config</span>`}
                      </td>
                      <td>${a.role ?? "custom"}</td>
                      <td>${a.model}</td>
                      <td>${a.heartbeat.enabled ? `${a.heartbeat.intervalMinutes}m` : "off"}</td>
                      <td>${a.runCount} / ${a.heartbeatCount} HB</td>
                      <td>
                        <div class="actions">
                          <button @click=${() => (this.showRunPrompt = this.showRunPrompt === a.id ? null : a.id)}>
                            Run
                          </button>
                          <button @click=${() => this.triggerHeartbeat(a.id)}>Heartbeat</button>
                          ${a.status === "running"
                            ? html`<button class="danger" @click=${() => this.abortAgent(a.id)}>Abort</button>`
                            : ""}
                          <button class="danger" @click=${() => this.removeAgent(a.id)}>Remove</button>
                        </div>
                      </td>
                    </tr>
                  `
                )}
              </tbody>
            </table>
          `}

      ${this.showRunPrompt
        ? html`
            <div class="run-panel">
              <h3>Run on: ${this.agents.find((a) => a.id === this.showRunPrompt)?.name ?? this.showRunPrompt}</h3>
              <textarea placeholder="Enter a prompt for Claude Code CLI..."></textarea>
              <div style="margin-top:8px;display:flex;gap:8px">
                <button class="primary" @click=${this.runPrompt} ?disabled=${this.running}>
                  ${this.running ? "Running..." : "Run"}
                </button>
                <button @click=${() => (this.showRunPrompt = null)}>Close</button>
              </div>
              ${this.runOutput ? html`<div class="output">${this.runOutput}</div>` : ""}
            </div>
          `
        : ""}
    `;
  }
}
