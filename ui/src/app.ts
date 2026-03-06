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
type AuthState = "loading" | "setup" | "login" | "authenticated";

@customElement("pulse-app")
export class PulseApp extends LitElement {
  @state() private currentView: View = "dashboard";
  @state() private viewParam = "";
  @state() private connected = false;
  @state() private online = navigator.onLine;
  @state() private sidebarOpen = false;
  @state() private darkMode = document.documentElement.getAttribute("data-theme") === "dark";
  @state() private authState: AuthState = "loading";
  @state() private authError = "";

  static styles = css`
    :host {
      display: flex;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
    }

    /* ── Auth screen ── */
    .auth-screen {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      min-height: 100vh;
    }

    .auth-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 40px;
      width: 100%;
      max-width: 360px;
      box-shadow: var(--shadow);
    }

    .auth-card h1 {
      font-size: 16px;
      font-weight: 700;
      color: var(--accent-light);
      letter-spacing: 0.5px;
      margin-bottom: 4px;
    }

    .auth-card .subtitle {
      font-size: 11px;
      color: var(--text-dim);
      margin-bottom: 28px;
    }

    .auth-card label {
      display: block;
      font-size: 11px;
      color: var(--text-dim);
      margin-bottom: 4px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    .auth-card input {
      width: 100%;
      padding: 10px 12px;
      font-family: inherit;
      font-size: 13px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      color: var(--text);
      margin-bottom: 16px;
      outline: none;
      transition: border-color 0.15s;
    }

    .auth-card input:focus {
      border-color: var(--accent);
    }

    .auth-card button[type="submit"] {
      width: 100%;
      padding: 10px;
      font-family: inherit;
      font-size: 13px;
      font-weight: 600;
      background: var(--accent);
      color: white;
      border: none;
      border-radius: 6px;
      cursor: pointer;
      transition: opacity 0.15s;
    }

    .auth-card button[type="submit"]:hover { opacity: 0.9; }

    .auth-error {
      font-size: 11px;
      color: var(--red);
      margin-bottom: 12px;
      padding: 6px 10px;
      background: rgba(255,82,82,0.08);
      border-radius: 4px;
    }

    .auth-loading {
      text-align: center;
      color: var(--text-dim);
      font-size: 12px;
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

    .footer-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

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

    .logout-btn {
      font-family: inherit;
      font-size: 10px;
      color: var(--text-dim);
      background: none;
      border: none;
      cursor: pointer;
      padding: 4px;
    }
    .logout-btn:hover { color: var(--red); }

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
    gateway.on("auth-required", () => {
      this.authState = "login";
    });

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

    this.checkAuth();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener("hashchange", this.handleHashChange);
  }

  private async checkAuth(): Promise<void> {
    try {
      const resp = await fetch("/api/auth/status");
      const data = await resp.json();

      if (data.needsSetup) {
        this.authState = "setup";
        return;
      }

      // Has existing session token?
      if (gateway.hasSession()) {
        this.authState = "authenticated";
        gateway.connect();
      } else {
        this.authState = "login";
      }
    } catch {
      // Server not reachable, try again later
      setTimeout(() => this.checkAuth(), 3000);
    }
  }

  private async handleSetup(e: Event): Promise<void> {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const username = (form.querySelector("[name=username]") as HTMLInputElement).value.trim();
    const password = (form.querySelector("[name=password]") as HTMLInputElement).value;

    if (!username || !password) {
      this.authError = "Username and password required";
      return;
    }
    if (password.length < 8) {
      this.authError = "Password must be at least 8 characters";
      return;
    }

    try {
      const resp = await fetch("/api/auth/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        this.authError = data.error || "Setup failed";
        return;
      }
      gateway.setSessionToken(data.token);
      this.authState = "authenticated";
      this.authError = "";
      gateway.connect();
    } catch {
      this.authError = "Connection failed";
    }
  }

  private async handleLogin(e: Event): Promise<void> {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const username = (form.querySelector("[name=username]") as HTMLInputElement).value.trim();
    const password = (form.querySelector("[name=password]") as HTMLInputElement).value;

    if (!username || !password) {
      this.authError = "Username and password required";
      return;
    }

    try {
      const resp = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        this.authError = data.error || "Login failed";
        return;
      }
      gateway.setSessionToken(data.token);
      this.authState = "authenticated";
      this.authError = "";
      gateway.connect();
    } catch {
      this.authError = "Connection failed";
    }
  }

  private async handleLogout(): Promise<void> {
    try {
      const token = localStorage.getItem("pulse-session");
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
    } catch { /* ignore */ }
    gateway.disconnect();
    gateway.clearSession();
    this.connected = false;
    this.authState = "login";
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

  private renderAuth() {
    if (this.authState === "loading") {
      return html`
        <div class="auth-screen">
          <div class="auth-card">
            <h1>CLAUDE PULSE</h1>
            <div class="auth-loading">Connecting...</div>
          </div>
        </div>
      `;
    }

    const isSetup = this.authState === "setup";
    return html`
      <div class="auth-screen">
        <div class="auth-card">
          <h1>CLAUDE PULSE</h1>
          <div class="subtitle">${isSetup ? "Create your admin account" : "Sign in to continue"}</div>
          ${this.authError ? html`<div class="auth-error">${this.authError}</div>` : ""}
          <form @submit=${isSetup ? this.handleSetup : this.handleLogin}>
            <label for="username">Username</label>
            <input name="username" type="text" autocomplete="username" required />
            <label for="password">Password</label>
            <input name="password" type="password" autocomplete="${isSetup ? "new-password" : "current-password"}" required />
            <button type="submit">${isSetup ? "Create Account" : "Sign In"}</button>
          </form>
        </div>
      </div>
    `;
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
        <div class="footer-row">
          <div class="status-bar">
            <span class="status-dot ${this.connected && this.online ? "connected" : ""}"></span>
            ${!this.online ? "Offline" : this.connected ? "Connected" : "Disconnected"}
          </div>
          <button class="logout-btn" @click=${() => this.handleLogout()}>Logout</button>
        </div>
      </div>
    `;
  }

  render() {
    if (this.authState !== "authenticated") {
      return this.renderAuth();
    }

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
