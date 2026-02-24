import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { gateway } from "./gateway-client.js";
import "./views/dashboard.js";
import "./views/agents.js";
import "./views/projects.js";
import "./views/heartbeat-grid.js";
import "./views/pipelines.js";
import "./views/logs.js";
import "./views/config.js";
import "./views/agent-detail.js";

type View = "dashboard" | "agents" | "agent-detail" | "projects" | "heartbeat" | "pipelines" | "logs" | "config";

@customElement("pulse-app")
export class PulseApp extends LitElement {
  @state() private currentView: View = "dashboard";
  @state() private viewParam = "";
  @state() private connected = false;
  @state() private online = navigator.onLine;

  static styles = css`
    :host {
      display: flex;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
    }

    .sidebar {
      width: 220px;
      background: var(--bg-card);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      flex-shrink: 0;
    }

    .logo {
      padding: 20px 16px;
      border-bottom: 1px solid var(--border);
    }

    .logo h1 {
      font-size: 14px;
      font-weight: 700;
      color: var(--accent-light);
      letter-spacing: 0.5px;
    }

    .logo .subtitle {
      font-size: 10px;
      color: var(--text-dim);
      margin-top: 2px;
    }

    .nav {
      flex: 1;
      padding: 8px;
    }

    .nav-section {
      font-size: 9px;
      text-transform: uppercase;
      letter-spacing: 1.5px;
      color: var(--text-dim);
      padding: 12px 12px 4px;
      opacity: 0.6;
    }

    .nav-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 12px;
      border-radius: var(--radius);
      cursor: pointer;
      font-size: 12px;
      color: var(--text-dim);
      transition: all 0.15s;
      border: none;
      background: none;
      width: 100%;
      text-align: left;
      font-family: inherit;
    }

    .nav-item:hover {
      background: var(--bg-hover);
      color: var(--text);
    }

    .nav-item.active {
      background: var(--accent);
      color: white;
    }

    .nav-item .icon {
      font-size: 14px;
      width: 20px;
      text-align: center;
    }

    .status-bar {
      padding: 12px 16px;
      border-top: 1px solid var(--border);
      font-size: 10px;
      color: var(--text-dim);
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .status-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--red);
    }

    .status-dot.connected {
      background: var(--green);
    }

    .main {
      flex: 1;
      overflow-y: auto;
      padding: 24px;
    }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    gateway.on("connection", (data: { connected: boolean }) => {
      this.connected = data.connected;
    });
    gateway.connect();
    window.addEventListener("online", () => { this.online = true; });
    window.addEventListener("offline", () => { this.online = false; });
    this.addEventListener("navigate", ((e: CustomEvent) => {
      const detail = e.detail;
      if (typeof detail === "string") {
        this.navigate(detail as View);
      } else if (detail?.view) {
        this.currentView = detail.view;
        this.viewParam = detail.param ?? "";
      }
    }) as EventListener);
  }

  private navigate(view: View): void {
    this.currentView = view;
  }

  private renderView() {
    switch (this.currentView) {
      case "dashboard":
        return html`<pulse-dashboard></pulse-dashboard>`;
      case "agents":
        return html`<pulse-agents></pulse-agents>`;
      case "agent-detail":
        return html`<pulse-agent-detail .agentId=${this.viewParam}></pulse-agent-detail>`;
      case "projects":
        return html`<pulse-projects></pulse-projects>`;
      case "heartbeat":
        return html`<pulse-heartbeat-grid></pulse-heartbeat-grid>`;
      case "pipelines":
        return html`<pulse-pipelines></pulse-pipelines>`;
      case "logs":
        return html`<pulse-logs></pulse-logs>`;
      case "config":
        return html`<pulse-config></pulse-config>`;
    }
  }

  render() {
    return html`
      <div class="sidebar">
        <div class="logo">
          <h1>CLAUDE PULSE</h1>
          <div class="subtitle">Project-Centric Agent Orchestration</div>
        </div>
        <nav class="nav">
          <div class="nav-section">Overview</div>
          <button class="nav-item ${this.currentView === "dashboard" ? "active" : ""}" @click=${() => this.navigate("dashboard")}>
            <span class="icon">&#9672;</span> Dashboard
          </button>
          <button class="nav-item ${this.currentView === "heartbeat" ? "active" : ""}" @click=${() => this.navigate("heartbeat")}>
            <span class="icon">&#9638;</span> Activity Grid
          </button>

          <div class="nav-section">Workspace</div>
          <button class="nav-item ${this.currentView === "projects" ? "active" : ""}" @click=${() => this.navigate("projects")}>
            <span class="icon">&#9744;</span> Projects
          </button>
          <button class="nav-item ${this.currentView === "agents" ? "active" : ""}" @click=${() => this.navigate("agents")}>
            <span class="icon">&#9673;</span> Agents
          </button>
          <button class="nav-item ${this.currentView === "pipelines" ? "active" : ""}" @click=${() => this.navigate("pipelines")}>
            <span class="icon">&#9655;</span> Pipelines
          </button>

          <div class="nav-section">System</div>
          <button class="nav-item ${this.currentView === "logs" ? "active" : ""}" @click=${() => this.navigate("logs")}>
            <span class="icon">&#8801;</span> Logs
          </button>
          <button class="nav-item ${this.currentView === "config" ? "active" : ""}" @click=${() => this.navigate("config")}>
            <span class="icon">&#9881;</span> Config
          </button>
        </nav>
        <div class="status-bar">
          <span class="status-dot ${this.connected && this.online ? "connected" : ""}"></span>
          ${!this.online ? "Offline" : this.connected ? "Connected" : "Disconnected"}
        </div>
      </div>
      <main class="main">${this.renderView()}</main>
    `;
  }
}
