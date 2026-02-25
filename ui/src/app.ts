import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { gateway } from "./gateway-client.js";
import "./views/dashboard.js";
import "./views/agents.js";
import "./views/projects.js";
import "./views/heartbeat-grid.js";
import "./views/logs.js";
import "./views/config.js";
import "./views/agent-detail.js";
import "./views/sessions.js";

type View = "dashboard" | "agents" | "agent-detail" | "projects" | "sessions" | "heartbeat" | "logs" | "config";

@customElement("pulse-app")
export class PulseApp extends LitElement {
  @state() private currentView: View = "dashboard";
  @state() private viewParam = "";
  @state() private connected = false;
  @state() private online = navigator.onLine;
  @state() private sidebarOpen = false;
  @state() private darkMode = document.documentElement.getAttribute("data-theme") === "dark";

  static styles = css`
    :host {
      display: flex;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
    }

    /* ── Mobile top bar ── */
    .mobile-header {
      display: none;
      position: fixed; top: 0; left: 0; right: 0; z-index: 101;
      height: 48px;
      background: var(--bg-card); border-bottom: 1px solid var(--border);
      align-items: center; padding: 0 12px; gap: 10px;
    }
    .hamburger {
      background: none; border: none; color: var(--text); font-size: 22px;
      cursor: pointer; padding: 4px 8px; line-height: 1;
    }
    .mobile-header h1 { font-size: 13px; font-weight: 700; color: var(--accent-light); }
    .mobile-header .status-dot { width: 6px; height: 6px; border-radius: 50%; margin-left: auto; }

    /* ── Overlay ── */
    .overlay {
      display: none; position: fixed; inset: 0; z-index: 199;
      background: rgba(0,0,0,0.5);
    }

    /* ── Sidebar ── */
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

    .sidebar-footer {
      border-top: 1px solid var(--border);
      padding: 8px 12px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .theme-toggle {
      display: flex; align-items: center; gap: 8px;
      padding: 8px 4px; cursor: pointer;
      background: none; border: none; color: var(--text-dim);
      font-family: inherit; font-size: 11px; width: 100%;
    }
    .theme-toggle:hover { color: var(--text); }
    .theme-toggle .icon { font-size: 14px; width: 20px; text-align: center; }

    .status-bar {
      padding: 6px 4px;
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

    /* ── Mobile breakpoint ── */
    @media (max-width: 768px) {
      .mobile-header { display: flex; }

      .sidebar {
        position: fixed; top: 0; left: 0; bottom: 0; z-index: 200;
        transform: translateX(-100%);
        transition: transform 0.25s ease;
      }
      .sidebar.open { transform: translateX(0); }

      .overlay.visible { display: block; }

      .main { padding: 60px 12px 16px; }
    }
  `;

  private isValidView(v: string): v is View {
    return ["dashboard", "agents", "agent-detail", "projects", "sessions", "heartbeat", "logs", "config"].includes(v);
  }

  private handleHashChange = (): void => {
    const h = window.location.hash.slice(1);
    if (h && this.isValidView(h)) {
      this.currentView = h as View;
    }
  };

  connectedCallback(): void {
    super.connectedCallback();

    const hash = window.location.hash.slice(1);
    if (hash && this.isValidView(hash)) {
      this.currentView = hash as View;
    }
    window.addEventListener("hashchange", this.handleHashChange);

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
        window.location.hash = detail.view;
      }
    }) as EventListener);
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("hashchange", this.handleHashChange);
  }

  private navigate(view: View): void {
    this.currentView = view;
    window.location.hash = view;
    this.sidebarOpen = false;
  }

  private toggleTheme(): void {
    this.darkMode = !this.darkMode;
    if (this.darkMode) {
      document.documentElement.setAttribute("data-theme", "dark");
      localStorage.setItem("pulse-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
      localStorage.removeItem("pulse-theme");
    }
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
      case "sessions":
        return html`<pulse-sessions></pulse-sessions>`;
      case "heartbeat":
        return html`<pulse-heartbeat-grid></pulse-heartbeat-grid>`;
      case "logs":
        return html`<pulse-logs></pulse-logs>`;
      case "config":
        return html`<pulse-config></pulse-config>`;
    }
  }

  private renderNav() {
    return html`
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
        <button class="nav-item ${this.currentView === "sessions" ? "active" : ""}" @click=${() => this.navigate("sessions")}>
          <span class="icon">&#9654;</span> Claude Remote
        </button>
        <button class="nav-item ${this.currentView === "agents" ? "active" : ""}" @click=${() => this.navigate("agents")}>
          <span class="icon">&#9673;</span> Agents
        </button>

        <div class="nav-section">System</div>
        <button class="nav-item ${this.currentView === "logs" ? "active" : ""}" @click=${() => this.navigate("logs")}>
          <span class="icon">&#8801;</span> Logs
        </button>
        <button class="nav-item ${this.currentView === "config" ? "active" : ""}" @click=${() => this.navigate("config")}>
          <span class="icon">&#9881;</span> Config
        </button>
      </nav>
      <div class="sidebar-footer">
        <button class="theme-toggle" @click=${() => this.toggleTheme()}>
          <span class="icon">${this.darkMode ? "\u2600" : "\u263D"}</span>
          ${this.darkMode ? "Light Mode" : "Dark Mode"}
        </button>
        <div class="status-bar">
          <span class="status-dot ${this.connected && this.online ? "connected" : ""}"></span>
          ${!this.online ? "Offline" : this.connected ? "Connected" : "Disconnected"}
        </div>
      </div>
    `;
  }

  render() {
    const isConn = this.connected && this.online;
    return html`
      <div class="mobile-header">
        <button class="hamburger" @click=${() => (this.sidebarOpen = !this.sidebarOpen)}>&#9776;</button>
        <h1>CLAUDE PULSE</h1>
        <span class="status-dot ${isConn ? "connected" : ""}"></span>
      </div>
      <div class="overlay ${this.sidebarOpen ? "visible" : ""}" @click=${() => (this.sidebarOpen = false)}></div>
      <div class="sidebar ${this.sidebarOpen ? "open" : ""}">${this.renderNav()}</div>
      <main class="main">${this.renderView()}</main>
    `;
  }
}
