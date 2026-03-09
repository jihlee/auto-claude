import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { unsafeSVG } from "lit/directives/unsafe-svg.js";
import { svg } from "lit";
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
      background: var(--bg-root);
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
      height: 52px;
      background: var(--bg-card);
      border-bottom: 1px solid var(--border);
      align-items: center; padding: 0 16px; gap: 12px;
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
    }
    .hamburger {
      background: none; border: none; color: var(--text); font-size: 20px;
      cursor: pointer; padding: 6px 8px; line-height: 1;
      border-radius: var(--radius-xs);
      transition: background var(--transition);
    }
    .hamburger:hover { background: var(--bg-hover); }
    .mobile-header .brand-text {
      font-family: var(--font-display); font-size: 14px; font-weight: 700;
      color: var(--text); letter-spacing: -0.02em;
    }
    .mobile-header .status-dot { width: 7px; height: 7px; border-radius: 50%; margin-left: auto; }

    /* ---- Overlay ---- */
    .overlay {
      display: none; position: fixed; inset: 0; z-index: 199;
      background: rgba(0,0,0,0.6);
      backdrop-filter: blur(4px);
      -webkit-backdrop-filter: blur(4px);
    }

    /* ---- Sidebar ---- */
    .sidebar {
      width: 240px;
      background: var(--bg-card);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      flex-shrink: 0;
      transition: width var(--transition-slow);
      position: relative;
      z-index: 10;
    }

    .logo {
      padding: 20px 20px 16px;
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .logo-mark {
      width: 32px;
      height: 32px;
      border-radius: var(--radius-sm);
      background: linear-gradient(135deg, var(--accent), var(--cyan, var(--accent)));
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      box-shadow: 0 0 16px var(--accent-glow);
    }

    .logo-mark svg {
      width: 18px;
      height: 18px;
    }

    .logo-text {
      display: flex;
      flex-direction: column;
      gap: 0;
      min-width: 0;
    }

    .logo-text h1 {
      font-family: var(--font-display);
      font-size: 15px;
      font-weight: 700;
      color: var(--text);
      letter-spacing: -0.03em;
      line-height: 1.2;
    }

    .logo-text .subtitle {
      font-size: 10.5px;
      color: var(--text-muted);
      font-weight: 400;
      line-height: 1.3;
    }

    .nav {
      flex: 1;
      padding: 4px 10px;
      overflow-y: auto;
    }

    .nav-section {
      font-family: var(--font-body);
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--text-muted);
      padding: 16px 10px 6px;
    }

    .nav-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 9px 10px;
      border-radius: var(--radius-sm);
      cursor: pointer;
      font-family: var(--font-body);
      font-size: 13px;
      font-weight: 450;
      color: var(--text-dim);
      transition: all var(--transition);
      border: none;
      background: none;
      width: 100%;
      text-align: left;
      position: relative;
    }

    .nav-item:hover {
      background: var(--bg-hover);
      color: var(--text);
    }

    .nav-item.active {
      background: var(--accent-subtle);
      color: var(--accent);
      font-weight: 500;
    }

    .nav-item.active::before {
      content: "";
      position: absolute;
      left: 0;
      top: 50%;
      transform: translateY(-50%);
      width: 3px;
      height: 18px;
      border-radius: 0 2px 2px 0;
      background: var(--accent);
    }

    .nav-item .icon {
      width: 18px;
      height: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      opacity: 0.6;
    }

    .nav-item.active .icon { opacity: 1; }

    .nav-item .icon svg {
      width: 16px;
      height: 16px;
      stroke: currentColor;
      fill: none;
      stroke-width: 1.75;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .sidebar-footer {
      border-top: 1px solid var(--border);
      padding: 10px 14px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .theme-toggle {
      display: flex; align-items: center; gap: 10px;
      padding: 8px 6px; cursor: pointer;
      background: none; border: none; color: var(--text-dim);
      font-family: var(--font-body); font-size: 12px; width: 100%;
      border-radius: var(--radius-xs);
      transition: all var(--transition);
    }
    .theme-toggle:hover { color: var(--text); background: var(--bg-hover); }
    .theme-toggle .icon { width: 18px; text-align: center; font-size: 14px; }

    .footer-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .status-bar {
      padding: 6px;
      font-size: 11px;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .status-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--red);
      transition: all var(--transition);
      flex-shrink: 0;
    }

    .status-dot.connected {
      background: var(--green);
      box-shadow: 0 0 8px var(--green-subtle);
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
      padding: 28px 32px;
      min-width: 0;
    }

    /* ---- View transition ---- */
    .view-container {
      animation: viewFadeIn 0.2s ease-out;
    }

    @keyframes viewFadeIn {
      from { opacity: 0; transform: translateY(4px); }
      to { opacity: 1; transform: translateY(0); }
    }

    /* ---- Mobile breakpoint ---- */
    @media (max-width: 768px) {
      .mobile-header { display: flex; }

      .sidebar {
        position: fixed; top: 0; left: 0; bottom: 0; z-index: 200;
        transform: translateX(-100%);
        transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1);
        box-shadow: var(--shadow-lg);
      }
      .sidebar.open { transform: translateX(0); }
      .overlay.visible { display: block; }
      .main { padding: 64px 16px 20px; }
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

  private navIcon(name: string) {
    const paths: Record<string, string> = {
      dashboard: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9z M9 22V12h6v10',
      grid: 'M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z',
      projects: 'M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z',
      sessions: 'M2 3h20v14H2z M8 21h8 M12 17v4',
      agents: 'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M12 1v2 M12 21v2 M4.22 4.22l1.42 1.42 M18.36 18.36l1.42 1.42 M1 12h2 M21 12h2 M4.22 19.78l1.42-1.42 M18.36 5.64l1.42-1.42',
      logs: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M16 13H8 M16 17H8 M10 9H8',
      config: 'M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    };
    return html`
      <span class="icon">
        <svg viewBox="0 0 24 24">
          ${svg`<path d="${paths[name] ?? ""}"/>`}
        </svg>
      </span>
    `;
  }

  private renderNav() {
    const navItems: { view: View; label: string; icon: string; section?: string }[] = [
      { section: "Overview", view: "dashboard", label: "Dashboard", icon: "dashboard" },
      { view: "heartbeat", label: "Activity Grid", icon: "grid" },
      { section: "Workspace", view: "projects", label: "Projects", icon: "projects" },
      { view: "sessions", label: "Claude Remote", icon: "sessions" },
      { view: "agents", label: "Agents", icon: "agents" },
      { section: "System", view: "logs", label: "Logs", icon: "logs" },
      { view: "config", label: "Config", icon: "config" },
    ];

    return html`
      <div class="logo">
        <div class="logo-mark">
          ${svg`<svg viewBox="0 0 24 24" fill="white"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>`}
        </div>
        <div class="logo-text">
          <h1>Claude Pulse</h1>
          <div class="subtitle">Agent Orchestration</div>
        </div>
      </div>
      <nav class="nav">
        ${navItems.map((item) => html`
          ${item.section ? html`<div class="nav-section">${item.section}</div>` : ""}
          <button class="nav-item ${this.currentView === item.view ? "active" : ""}" @click=${() => this.navigate(item.view)}>
            ${this.navIcon(item.icon)}
            ${item.label}
          </button>
        `)}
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
        <button class="hamburger" @click=${() => (this.sidebarOpen = !this.sidebarOpen)}>
          ${svg`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`}
        </button>
        <span class="brand-text">Claude Pulse</span>
        <span class="status-dot ${isConn ? "connected" : ""}"></span>
      </div>
      <div class="overlay ${this.sidebarOpen ? "visible" : ""}" @click=${() => (this.sidebarOpen = false)}></div>
      <div class="sidebar ${this.sidebarOpen ? "open" : ""}">${this.renderNav()}</div>
      <main class="main">
        <div class="view-container">${this.renderView()}</div>
      </main>
    `;
  }
}
