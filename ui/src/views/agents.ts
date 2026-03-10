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
  activeCronJobId: string | null;
}

@customElement("pulse-agents")
export class PulseAgents extends LitElement {
  @state() private agents: AgentInfo[] = [];
  @state() private showRunPrompt: string | null = null;
  @state() private runOutput = "";
  @state() private running = false;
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

    .toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 16px;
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
    button.primary { background: var(--accent); border-color: var(--accent); color: white; font-weight: 500; }
    button.primary:hover { background: var(--accent-hover); }
    button.danger { border-color: var(--red); color: var(--red); }
    button.danger:hover { background: var(--red-subtle); }

    .form {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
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
      font-family: var(--font-body);
      font-size: 12px;
      padding: 6px 10px;
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-xs);
      color: var(--text);
      flex: 1;
      transition: border-color var(--transition);
    }

    input:focus, select:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-glow);
    }

    table {
      width: 100%;
      border-collapse: collapse;
      background: var(--bg-card);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      overflow: hidden;
    }

    th {
      font-family: var(--font-body);
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--text-dim);
      text-align: left;
      padding: 10px 16px;
      background: var(--bg-inset);
    }

    td {
      font-family: var(--font-body);
      font-size: 13px;
      padding: 12px 16px;
      border-bottom: 1px solid var(--border-subtle);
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
      box-shadow: 0 0 6px currentColor;
    }

    .dot-idle { background: var(--green); }
    .dot-running { background: var(--yellow); }
    .dot-heartbeat { background: var(--accent); }
    .dot-error { background: var(--red); }

    .source-badge {
      font-size: 10px;
      padding: 2px 8px;
      border-radius: 20px;
      background: var(--accent-subtle);
      color: var(--accent);
      font-weight: 600;
      border: 1px solid var(--accent);
      margin-left: 4px;
    }

    .actions {
      display: flex;
      gap: 4px;
    }

    .actions button {
      padding: 4px 8px;
      font-size: 10px;
      border-radius: var(--radius-xs);
    }

    .run-panel {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      padding: 16px;
      margin-top: 16px;
    }

    .run-panel h3 {
      font-family: var(--font-display);
      font-size: 14px;
      font-weight: 600;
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
    }

    textarea:focus {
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

    .empty {
      font-family: var(--font-body);
      font-size: 13px;
      text-align: center;
      padding: 60px;
      color: var(--text-dim);
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchAgents();
    const unsub = gateway.on("agent", () => this.fetchAgents());
    this.unsubscribers.push(unsub);
    const connUnsub = gateway.on("connection", (data: any) => {
      if (data.connected) this.fetchAgents();
    });
    this.unsubscribers.push(connUnsub);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    for (const unsub of this.unsubscribers) unsub();
  }

  private async fetchAgents(): Promise<void> {
    if (!gateway.connected) return;
    try {
      this.agents = await gateway.request("agents.list");
    } catch {
      // retry later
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

    const agentId = this.showRunPrompt;
    this.running = true;
    this.runOutput = "Running...\n";

    // Listen for streaming output and completion via events
    const cleanups: Array<() => void> = [];

    const onOutput = gateway.on("agent", (payload: any) => {
      if (payload.agentId !== agentId) return;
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
        this.fetchAgents();
        this.requestUpdate();
      } else if (payload.type === "agent:run:error") {
        this.runOutput = `Error: ${payload.data?.error || "Unknown error"}`;
        this.running = false;
        cleanups.forEach((fn) => fn());
        this.fetchAgents();
        this.requestUpdate();
      }
    });
    cleanups.push(onOutput);

    try {
      await gateway.request("agents.run", {
        agentId,
        prompt,
      });
    } catch (err) {
      this.runOutput = `Error: ${err instanceof Error ? err.message : String(err)}`;
      this.running = false;
      cleanups.forEach((fn) => fn());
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
      </div>

      ${this.agents.length === 0
        ? html`<div class="empty">No agents discovered. Sync from ~/.claude/agents via the Projects page.</div>`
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
                    <tr @click=${() => this.navigateToAgent(a.id)} style="cursor:pointer">
                      <td>
                        <span class="status-dot dot-${a.status}"></span>
                        ${a.status}
                      </td>
                      <td>
                        <strong>${a.name}</strong>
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
                          <button @click=${(e: Event) => { e.stopPropagation(); this.showRunPrompt = this.showRunPrompt === a.id ? null : a.id; }}>
                            Run
                          </button>
                          <button @click=${(e: Event) => { e.stopPropagation(); this.triggerHeartbeat(a.id); }}>Heartbeat</button>
                          ${a.status === "running"
                            ? html`<button class="danger" @click=${(e: Event) => { e.stopPropagation(); this.abortAgent(a.id); }}>Abort</button>`
                            : ""}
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
