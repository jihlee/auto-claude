import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { gateway } from "../gateway-client.js";

@customElement("pulse-config")
export class PulseConfig extends LitElement {
  @state() private config: any = null;
  @state() private editing = false;
  @state() private editText = "";
  @state() private health: any = null;
  @state() private methods: string[] = [];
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

    h3 {
      font-family: var(--font-display);
      font-size: 15px;
      font-weight: 600;
      letter-spacing: -0.02em;
      margin: 20px 0 10px;
      color: var(--accent);
    }

    .card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      padding: 20px;
      margin-bottom: 16px;
    }

    .info-grid {
      display: grid;
      grid-template-columns: 140px 1fr;
      font-family: var(--font-body);
      font-size: 13px;
      gap: 8px;
    }

    .info-label {
      color: var(--text-muted);
      font-weight: 500;
    }

    pre {
      font-family: var(--font-mono);
      font-size: 12px;
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: 12px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }

    textarea {
      font-family: var(--font-mono);
      font-size: 12px;
      width: 100%;
      min-height: 300px;
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      color: var(--text);
      padding: 12px;
      resize: vertical;
    }

    textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-glow); }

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

    .btn-group {
      display: flex;
      gap: 8px;
      margin-top: 10px;
    }

    .methods-list {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .method-tag {
      font-family: var(--font-mono);
      font-size: 11px;
      padding: 4px 10px;
      background: var(--bg-inset);
      border: 1px solid var(--border);
      border-radius: 20px;
      color: var(--text-dim);
      transition: all var(--transition);
    }

    .method-tag:hover {
      border-color: var(--accent);
      color: var(--accent);
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchData();
    this.unsubscribers.push(gateway.on("connection", (data: any) => {
      if (data.connected) this.fetchData();
    }));
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribers.forEach(fn => fn());
    this.unsubscribers = [];
  }

  private async fetchData(): Promise<void> {
    if (!gateway.connected) return;
    try {
      const [config, health, methods] = await Promise.all([
        gateway.request("config.get"),
        gateway.request("health"),
        gateway.request("methods"),
      ]);
      this.config = config;
      this.health = health;
      this.methods = methods;
    } catch {
      // retry later
    }
  }

  private startEdit(): void {
    this.editText = JSON.stringify(this.config, null, 2);
    this.editing = true;
  }

  private async saveConfig(): Promise<void> {
    try {
      const parsed = JSON.parse(this.editText);
      await gateway.request("config.set", parsed);
      this.editing = false;
      this.fetchData();
    } catch (err) {
      alert(`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  render() {
    return html`
      <h2>Configuration</h2>

      ${this.health
        ? html`
            <div class="card">
              <h3>System Health</h3>
              <div class="info-grid">
                <span class="info-label">Status</span><span>${this.health.status}</span>
                <span class="info-label">Uptime</span><span>${Math.floor(this.health.uptime / 60)} minutes</span>
                <span class="info-label">Agents</span><span>${this.health.agents}</span>
                <span class="info-label">Running</span><span>${this.health.running}</span>
                <span class="info-label">Memory</span><span>${this.health.memoryMB} MB</span>
              </div>
            </div>
          `
        : ""}

      <div class="card">
        <h3>Gateway API Methods</h3>
        <div class="methods-list">
          ${this.methods.map((m) => html`<span class="method-tag">${m}</span>`)}
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <h3 style="margin:0">Configuration File</h3>
          ${!this.editing
            ? html`<button @click=${this.startEdit}>Edit</button>`
            : ""}
        </div>

        ${this.editing
          ? html`
              <textarea .value=${this.editText} @input=${(e: Event) => (this.editText = (e.target as HTMLTextAreaElement).value)}></textarea>
              <div class="btn-group">
                <button class="primary" @click=${this.saveConfig}>Save</button>
                <button @click=${() => (this.editing = false)}>Cancel</button>
              </div>
            `
          : html`<pre>${this.config ? JSON.stringify(this.config, null, 2) : "Loading..."}</pre>`}
      </div>
    `;
  }
}
