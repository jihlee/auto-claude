import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { gateway } from "../gateway-client.js";

interface ProjectInfo {
  id: string;
  name: string;
  description: string;
  githubRepo?: string;
  localPath?: string;
  agentIds: string[];
  linear: {
    enabled: boolean;
    handlerAgentId?: string;
    teamKey?: string;
    labels: string[];
  };
  createdAt: string;
}

interface AgentInfo {
  id: string;
  name: string;
  role: string;
  model: string;
  status: string;
  projectId?: string;
  source: string;
}

@customElement("pulse-projects")
export class PulseProjects extends LitElement {
  @state() private projects: ProjectInfo[] = [];
  @state() private agents: AgentInfo[] = [];
  @state() private showCreateForm = false;
  @state() private selectedProject: ProjectInfo | null = null;
  @state() private claudeAgents: { filename: string; name: string; model: string; description: string }[] = [];

  static styles = css`
    :host { display: block; }
    h2 { font-size: 18px; font-weight: 700; margin-bottom: 20px; }
    h3 { font-size: 14px; font-weight: 600; margin: 16px 0 8px; color: var(--accent-light); }

    .toolbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }

    button {
      font-family: inherit; font-size: 11px; padding: 6px 14px;
      border-radius: var(--radius); border: 1px solid var(--border);
      background: var(--bg-card); color: var(--text); cursor: pointer;
    }
    button:hover { border-color: var(--accent); }
    button.primary { background: var(--accent); border-color: var(--accent); color: white; }
    button.primary:hover { background: var(--accent-light); }
    button.danger { border-color: var(--red); color: var(--red); }
    button.small { font-size: 10px; padding: 3px 8px; }

    .form {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 16px; margin-bottom: 16px;
    }
    .form-row { display: flex; gap: 12px; margin-bottom: 10px; align-items: center; }
    .form-row label { font-size: 11px; color: var(--text-dim); min-width: 90px; }
    input, select, textarea {
      font-family: inherit; font-size: 12px; padding: 6px 10px;
      background: var(--bg); border: 1px solid var(--border); border-radius: 4px;
      color: var(--text); flex: 1;
    }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--accent); }

    .project-grid {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 12px;
    }

    .project-card {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 16px; cursor: pointer;
      transition: border-color 0.15s;
    }
    .project-card:hover { border-color: var(--accent); }
    .project-card.selected { border-color: var(--accent-light); background: var(--bg-hover); }

    .project-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
    .project-name { font-size: 14px; font-weight: 600; }

    .github-link {
      font-size: 10px; color: var(--accent-light);
      text-decoration: none; display: flex; align-items: center; gap: 4px;
    }

    .agent-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .agent-tag {
      font-size: 10px; padding: 3px 8px; border-radius: 10px;
      border: 1px solid var(--border); color: var(--text-dim);
      display: flex; align-items: center; gap: 4px;
    }
    .agent-tag .source-badge {
      font-size: 8px; padding: 1px 4px; border-radius: 3px;
      background: var(--accent); color: white;
    }
    .agent-tag .status-dot {
      width: 6px; height: 6px; border-radius: 50%;
    }
    .dot-idle { background: var(--green); }
    .dot-running { background: var(--yellow); }
    .dot-error { background: var(--red); }

    .detail-panel {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 16px; margin-top: 16px;
    }

    .add-agent-row { display: flex; gap: 8px; margin-top: 8px; align-items: center; }

    .stat-row { display: flex; gap: 16px; font-size: 11px; color: var(--text-dim); margin-bottom: 6px; }
    .stat-row span { color: var(--text); }

    .linear-config {
      background: var(--bg); border: 1px solid var(--border);
      border-radius: 4px; padding: 12px; margin-top: 8px;
    }
    .linear-config .badge {
      font-size: 10px; padding: 2px 6px; border-radius: 4px;
    }
    .badge-on { background: rgba(0,210,160,0.15); color: var(--green); }
    .badge-off { background: rgba(136,136,153,0.15); color: var(--text-dim); }

    .empty { text-align: center; padding: 40px; color: var(--text-dim); font-size: 12px; }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchData();
    gateway.on("project", () => this.fetchData());
    gateway.on("agent", () => this.fetchData());
  }

  private async fetchData(): Promise<void> {
    if (!gateway.connected) return;
    try {
      const [projects, agents] = await Promise.all([
        gateway.request("projects.list"),
        gateway.request("agents.list"),
      ]);
      this.projects = projects;
      this.agents = agents;
    } catch { /* retry */ }
  }

  private async discoverClaude(): Promise<void> {
    try {
      this.claudeAgents = await gateway.request("claude.discover");
    } catch { /* retry */ }
  }

  private async syncClaude(): Promise<void> {
    try {
      const result = await gateway.request("claude.sync");
      this.fetchData();
      alert(`Synced: ${result.created} created, ${result.updated} updated, ${result.total} total`);
    } catch (err) {
      console.error(err);
    }
  }

  private async scanClaudeProjects(): Promise<void> {
    try {
      const discovered = await gateway.request("projects.scanClaude") as Array<{
        name: string;
        localPath: string;
        githubRepo?: string;
        description?: string;
      }>;

      if (discovered.length === 0) {
        alert("No projects found in ~/.claude/projects");
        return;
      }

      // Filter out already-registered projects
      const existingPaths = new Set(this.projects.map((p) => p.localPath));
      const newProjects = discovered.filter((d) => !existingPaths.has(d.localPath));

      if (newProjects.length === 0) {
        alert(`Found ${discovered.length} projects, all already registered.`);
        return;
      }

      // Register new projects
      let created = 0;
      for (const d of newProjects) {
        try {
          await gateway.request("projects.create", {
            name: d.name,
            description: d.description,
            githubRepo: d.githubRepo,
            localPath: d.localPath,
          });
          created++;
        } catch { /* skip individual failures */ }
      }

      this.fetchData();
      alert(`Discovered ${discovered.length} projects, registered ${created} new.`);
    } catch (err) {
      console.error(err);
    }
  }

  private async createProject(e: Event): Promise<void> {
    e.preventDefault();
    const form = this.shadowRoot!.querySelector("form") as HTMLFormElement;
    const data = new FormData(form);
    try {
      await gateway.request("projects.create", {
        name: (data.get("name") as string).trim(),
        description: (data.get("description") as string) || "",
        githubRepo: (data.get("githubRepo") as string) || undefined,
        localPath: (data.get("localPath") as string) || undefined,
      });
      this.showCreateForm = false;
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async linkAgent(projectId: string): Promise<void> {
    const select = this.shadowRoot!.querySelector(".add-agent-select") as HTMLSelectElement;
    if (!select?.value) return;
    try {
      await gateway.request("projects.linkAgent", { projectId, agentId: select.value });
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async unlinkAgent(projectId: string, agentId: string): Promise<void> {
    try {
      await gateway.request("projects.unlinkAgent", { projectId, agentId });
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async removeProject(projectId: string): Promise<void> {
    if (!confirm("Remove this project?")) return;
    try {
      await gateway.request("projects.remove", { projectId });
      this.selectedProject = null;
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async updateLinear(projectId: string, field: string, value: unknown): Promise<void> {
    const project = this.projects.find((p) => p.id === projectId);
    if (!project) return;
    try {
      await gateway.request("projects.update", {
        projectId,
        linear: { ...project.linear, [field]: value },
      });
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private getAgentName(id: string): string {
    return this.agents.find((a) => a.id === id)?.name ?? id;
  }

  render() {
    const unlinked = this.agents.filter(
      (a) => !this.projects.some((p) => p.agentIds.includes(a.id))
    );

    return html`
      <div class="toolbar">
        <h2>Projects</h2>
        <div style="display:flex;gap:8px">
          <button @click=${this.scanClaudeProjects}>Scan Claude Projects</button>
          <button @click=${this.syncClaude}>Sync ~/.claude Agents</button>
          <button class="primary" @click=${() => (this.showCreateForm = !this.showCreateForm)}>
            ${this.showCreateForm ? "Cancel" : "+ New Project"}
          </button>
        </div>
      </div>

      ${this.showCreateForm ? html`
        <form class="form" @submit=${this.createProject}>
          <div class="form-row">
            <label>Name</label>
            <input name="name" placeholder="my-project" required />
          </div>
          <div class="form-row">
            <label>GitHub Repo</label>
            <input name="githubRepo" placeholder="owner/repo or https://github.com/owner/repo" />
          </div>
          <div class="form-row">
            <label>Local Path</label>
            <input name="localPath" placeholder="/home/user/workspace/project" />
          </div>
          <div class="form-row">
            <label>Description</label>
            <input name="description" placeholder="Project description" />
          </div>
          <div class="form-row" style="justify-content:flex-end">
            <button type="submit" class="primary">Create Project</button>
          </div>
        </form>
      ` : ""}

      ${this.projects.length === 0 && !this.showCreateForm ? html`
        <div class="empty">
          No projects yet. Create a project and link it to a GitHub repo.<br>
          Then assign agents to work on it.
        </div>
      ` : html`
        <div class="project-grid">
          ${this.projects.map((p) => html`
            <div class="project-card ${this.selectedProject?.id === p.id ? "selected" : ""}"
                 @click=${() => { this.selectedProject = this.selectedProject?.id === p.id ? null : p; }}>
              <div class="project-header">
                <span class="project-name">${p.name}</span>
                <span style="font-size:10px;color:var(--text-dim)">${p.agentIds.length} agents</span>
              </div>
              ${p.githubRepo ? html`<div style="font-size:10px;color:var(--accent-light);margin-bottom:6px">${p.githubRepo}</div>` : ""}
              ${p.description ? html`<div style="font-size:11px;color:var(--text-dim);margin-bottom:8px">${p.description}</div>` : ""}
              <div class="agent-list">
                ${p.agentIds.map((aid) => {
                  const agent = this.agents.find((a) => a.id === aid);
                  return html`
                    <span class="agent-tag">
                      <span class="status-dot dot-${agent?.status ?? "idle"}"></span>
                      ${agent?.name ?? aid}
                      ${agent?.source === "claude" ? html`<span class="source-badge">claude</span>` : ""}
                    </span>
                  `;
                })}
                ${p.agentIds.length === 0 ? html`<span style="font-size:10px;color:var(--text-dim)">No agents linked</span>` : ""}
              </div>
              ${p.linear.enabled ? html`<div style="margin-top:6px"><span class="badge badge-on">Linear</span></div>` : ""}
            </div>
          `)}
        </div>
      `}

      ${this.selectedProject ? this.renderDetail(unlinked) : ""}
    `;
  }

  private renderDetail(unlinked: AgentInfo[]) {
    const p = this.selectedProject!;
    return html`
      <div class="detail-panel">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <h3>Project: ${p.name}</h3>
          <button class="danger" @click=${() => this.removeProject(p.id)}>Remove</button>
        </div>

        <div class="stat-row">
          <div>Agents: <span>${p.agentIds.length}</span></div>
          ${p.githubRepo ? html`<div>GitHub: <span>${p.githubRepo}</span></div>` : ""}
          ${p.localPath ? html`<div>Path: <span>${p.localPath}</span></div>` : ""}
        </div>

        <h3>Linked Agents</h3>
        ${p.agentIds.map((aid) => {
          const agent = this.agents.find((a) => a.id === aid);
          return html`
            <div style="display:flex;align-items:center;gap:8px;padding:4px 0;font-size:11px">
              <span class="status-dot dot-${agent?.status ?? "idle"}" style="width:6px;height:6px;border-radius:50%;display:inline-block"></span>
              <span>${agent?.name ?? aid}</span>
              <span style="color:var(--text-dim)">(${agent?.role ?? "?"} / ${agent?.model ?? "?"})</span>
              ${agent?.source === "claude" ? html`<span style="font-size:9px;color:var(--accent);border:1px solid var(--accent);padding:1px 4px;border-radius:3px">claude</span>` : ""}
              <button class="danger small" @click=${() => this.unlinkAgent(p.id, aid)}>Unlink</button>
            </div>
          `;
        })}
        ${p.agentIds.length === 0 ? html`<div style="font-size:10px;color:var(--text-dim)">No agents linked yet</div>` : ""}

        ${unlinked.length > 0 ? html`
          <div class="add-agent-row">
            <select class="add-agent-select">
              ${unlinked.map((a) => html`<option value=${a.id}>${a.name} (${a.role}) ${a.source === "claude" ? "[claude]" : ""}</option>`)}
            </select>
            <button @click=${() => this.linkAgent(p.id)}>Link Agent</button>
          </div>
        ` : ""}

        <h3>Linear Webhook</h3>
        <div class="linear-config">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
            <span class="badge ${p.linear.enabled ? "badge-on" : "badge-off"}">${p.linear.enabled ? "Enabled" : "Disabled"}</span>
            <button class="small" @click=${() => this.updateLinear(p.id, "enabled", !p.linear.enabled)}>
              ${p.linear.enabled ? "Disable" : "Enable"}
            </button>
          </div>
          ${p.linear.enabled ? html`
            <div style="display:flex;flex-direction:column;gap:6px;font-size:11px">
              <div style="display:flex;align-items:center;gap:8px">
                <span style="color:var(--text-dim);min-width:100px">Handler Agent:</span>
                <select style="flex:1;font-size:11px" .value=${p.linear.handlerAgentId ?? ""}
                  @change=${(e: Event) => this.updateLinear(p.id, "handlerAgentId", (e.target as HTMLSelectElement).value || undefined)}>
                  <option value="">-- Select agent --</option>
                  ${p.agentIds.map((aid) => {
                    const agent = this.agents.find((a) => a.id === aid);
                    return html`<option value=${aid} ?selected=${p.linear.handlerAgentId === aid}>${agent?.name ?? aid}</option>`;
                  })}
                </select>
              </div>
              <div style="display:flex;align-items:center;gap:8px">
                <span style="color:var(--text-dim);min-width:100px">Team Key:</span>
                <input style="flex:1;font-size:11px" placeholder="ENG" .value=${p.linear.teamKey ?? ""}
                  @change=${(e: Event) => this.updateLinear(p.id, "teamKey", (e.target as HTMLInputElement).value || undefined)} />
              </div>
            </div>
          ` : html`
            <div style="font-size:10px;color:var(--text-dim)">
              Send POST to <code>/api/webhooks/linear</code> with Linear webhook payload.
            </div>
          `}
        </div>
      </div>
    `;
  }
}
