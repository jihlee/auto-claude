import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { gateway } from "../gateway-client.js";

interface TeamInfo {
  id: string;
  name: string;
  description: string;
  coordinatorId: string | null;
  memberIds: string[];
  status: string;
  createdAt: number;
}

interface AgentInfo {
  id: string;
  name: string;
  role: string;
  model: string;
  status: string;
  team?: string;
}

@customElement("pulse-teams")
export class PulseTeams extends LitElement {
  @state() private teams: TeamInfo[] = [];
  @state() private agents: AgentInfo[] = [];
  @state() private showCreateForm = false;
  @state() private selectedTeam: TeamInfo | null = null;
  @state() private taskPrompt = "";
  @state() private taskResult = "";
  @state() private running = false;
  @state() private messages: any[] = [];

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
    button.danger { border-color: var(--red); color: var(--red); }

    .form {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 16px; margin-bottom: 16px;
    }
    .form-row { display: flex; gap: 12px; margin-bottom: 10px; align-items: center; }
    .form-row label { font-size: 11px; color: var(--text-dim); min-width: 80px; }
    input, select, textarea {
      font-family: inherit; font-size: 12px; padding: 6px 10px;
      background: var(--bg); border: 1px solid var(--border); border-radius: 4px;
      color: var(--text); flex: 1;
    }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--accent); }
    textarea { min-height: 60px; resize: vertical; }

    .team-grid {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px;
    }

    .team-card {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 16px; cursor: pointer;
      transition: border-color 0.15s;
    }
    .team-card:hover { border-color: var(--accent); }
    .team-card.selected { border-color: var(--accent-light); background: var(--bg-hover); }

    .team-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
    .team-name { font-size: 14px; font-weight: 600; }

    .member-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .member-tag {
      font-size: 10px; padding: 3px 8px; border-radius: 10px;
      border: 1px solid var(--border); color: var(--text-dim);
    }
    .member-tag.coordinator { border-color: var(--accent); color: var(--accent-light); }
    .member-tag .role { color: var(--text-dim); font-size: 9px; }

    .detail-panel {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 16px; margin-top: 16px;
    }

    .add-member-row { display: flex; gap: 8px; margin-top: 8px; align-items: center; }

    .output {
      background: var(--bg); border: 1px solid var(--border); border-radius: 4px;
      padding: 12px; margin-top: 10px; font-size: 11px; max-height: 300px;
      overflow-y: auto; white-space: pre-wrap; color: var(--text-dim);
    }

    .msg-list { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; max-height: 200px; overflow-y: auto; }
    .msg-item {
      font-size: 10px; padding: 6px 8px; background: var(--bg); border-radius: 4px;
      border: 1px solid var(--border);
    }
    .msg-from { color: var(--accent-light); font-weight: 600; }
    .msg-to { color: var(--blue); }
    .msg-type { color: var(--text-dim); text-transform: uppercase; font-size: 9px; }

    .empty { text-align: center; padding: 40px; color: var(--text-dim); font-size: 12px; }

    .stat-row { display: flex; gap: 16px; font-size: 11px; color: var(--text-dim); margin-bottom: 6px; }
    .stat-row span { color: var(--text); }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchData();
    gateway.on("team", () => this.fetchData());
    gateway.on("message", () => this.fetchMessages());
  }

  private async fetchData(): Promise<void> {
    if (!gateway.connected) return;
    try {
      const [teams, agents] = await Promise.all([
        gateway.request("teams.list"),
        gateway.request("agents.list"),
      ]);
      this.teams = teams;
      this.agents = agents;
    } catch { /* retry */ }
  }

  private async fetchMessages(): Promise<void> {
    if (!gateway.connected) return;
    try {
      this.messages = await gateway.request("messages.all", { limit: 50 });
    } catch { /* retry */ }
  }

  private async createTeam(e: Event): Promise<void> {
    e.preventDefault();
    const form = this.shadowRoot!.querySelector("form") as HTMLFormElement;
    const data = new FormData(form);
    try {
      await gateway.request("teams.create", {
        name: (data.get("name") as string).trim(),
        description: (data.get("description") as string) || "",
      });
      this.showCreateForm = false;
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async addMember(teamId: string): Promise<void> {
    const select = this.shadowRoot!.querySelector(".add-member-select") as HTMLSelectElement;
    if (!select?.value) return;
    try {
      await gateway.request("teams.addMember", { teamId, agentId: select.value });
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async removeMember(teamId: string, agentId: string): Promise<void> {
    try {
      await gateway.request("teams.removeMember", { teamId, agentId });
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async setCoordinator(teamId: string, agentId: string): Promise<void> {
    try {
      await gateway.request("teams.setCoordinator", { teamId, agentId });
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async disbandTeam(teamId: string): Promise<void> {
    if (!confirm("Disband this team?")) return;
    try {
      await gateway.request("teams.disband", { teamId });
      this.selectedTeam = null;
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async runTeamTask(): Promise<void> {
    if (!this.selectedTeam || !this.taskPrompt.trim() || this.running) return;
    this.running = true;
    this.taskResult = "Running coordinated task...\n";
    try {
      const result = await gateway.request("teams.run", {
        teamId: this.selectedTeam.id,
        task: this.taskPrompt,
      });
      this.taskResult = `Rounds: ${result.rounds}, Delegations: ${result.delegations}\n\n${result.response}`;
    } catch (err) {
      this.taskResult = `Error: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.running = false;
      this.fetchMessages();
    }
  }

  private getAgentName(id: string): string {
    return this.agents.find((a) => a.id === id)?.name ?? id;
  }

  render() {
    const unassigned = this.agents.filter(
      (a) => !this.teams.some((t) => t.memberIds.includes(a.id))
    );

    return html`
      <div class="toolbar">
        <h2>Teams</h2>
        <button class="primary" @click=${() => (this.showCreateForm = !this.showCreateForm)}>
          ${this.showCreateForm ? "Cancel" : "+ New Team"}
        </button>
      </div>

      ${this.showCreateForm ? html`
        <form class="form" @submit=${this.createTeam}>
          <div class="form-row">
            <label>Name</label>
            <input name="name" placeholder="alpha-team" required />
          </div>
          <div class="form-row">
            <label>Description</label>
            <input name="description" placeholder="Feature development team" />
          </div>
          <div class="form-row" style="justify-content:flex-end">
            <button type="submit" class="primary">Create Team</button>
          </div>
        </form>
      ` : ""}

      ${this.teams.length === 0 ? html`
        <div class="empty">No teams yet. Create a team and add agents to enable multi-agent coordination.</div>
      ` : html`
        <div class="team-grid">
          ${this.teams.map((t) => html`
            <div class="team-card ${this.selectedTeam?.id === t.id ? "selected" : ""}"
                 @click=${() => { this.selectedTeam = this.selectedTeam?.id === t.id ? null : t; this.fetchMessages(); }}>
              <div class="team-header">
                <span class="team-name">${t.name}</span>
                <span style="font-size:10px;color:var(--text-dim)">${t.memberIds.length} members</span>
              </div>
              ${t.description ? html`<div style="font-size:11px;color:var(--text-dim);margin-bottom:8px">${t.description}</div>` : ""}
              <div class="member-list">
                ${t.memberIds.map((mid) => {
                  const agent = this.agents.find((a) => a.id === mid);
                  const isCoor = t.coordinatorId === mid;
                  return html`
                    <span class="member-tag ${isCoor ? "coordinator" : ""}">
                      ${agent?.name ?? mid}
                      ${isCoor ? " (coord)" : ""}
                      <span class="role">${agent?.role ?? ""}</span>
                    </span>
                  `;
                })}
                ${t.memberIds.length === 0 ? html`<span style="font-size:10px;color:var(--text-dim)">No members</span>` : ""}
              </div>
            </div>
          `)}
        </div>
      `}

      ${this.selectedTeam ? html`
        <div class="detail-panel">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <h3>Team: ${this.selectedTeam.name}</h3>
            <button class="danger" @click=${() => this.disbandTeam(this.selectedTeam!.id)}>Disband</button>
          </div>

          <div class="stat-row">
            <div>Coordinator: <span>${this.selectedTeam.coordinatorId ? this.getAgentName(this.selectedTeam.coordinatorId) : "none"}</span></div>
            <div>Members: <span>${this.selectedTeam.memberIds.length}</span></div>
          </div>

          <h3>Members</h3>
          ${this.selectedTeam.memberIds.map((mid) => {
            const agent = this.agents.find((a) => a.id === mid);
            return html`
              <div style="display:flex;align-items:center;gap:8px;padding:4px 0;font-size:11px">
                <span>${agent?.name ?? mid}</span>
                <span style="color:var(--text-dim)">(${agent?.role ?? "?"})</span>
                ${this.selectedTeam!.coordinatorId !== mid
                  ? html`<button style="font-size:9px;padding:2px 6px" @click=${() => this.setCoordinator(this.selectedTeam!.id, mid)}>Set Coordinator</button>`
                  : html`<span style="color:var(--accent-light);font-size:9px">COORDINATOR</span>`}
                <button class="danger" style="font-size:9px;padding:2px 6px" @click=${() => this.removeMember(this.selectedTeam!.id, mid)}>Remove</button>
              </div>
            `;
          })}

          ${unassigned.length > 0 ? html`
            <div class="add-member-row">
              <select class="add-member-select">
                ${unassigned.map((a) => html`<option value=${a.id}>${a.name} (${a.role})</option>`)}
              </select>
              <button @click=${() => this.addMember(this.selectedTeam!.id)}>Add Member</button>
            </div>
          ` : ""}

          <h3>Run Coordinated Task</h3>
          <textarea placeholder="Describe the task for the team..."
            .value=${this.taskPrompt}
            @input=${(e: Event) => (this.taskPrompt = (e.target as HTMLTextAreaElement).value)}></textarea>
          <div style="margin-top:8px;display:flex;gap:8px">
            <button class="primary" @click=${this.runTeamTask} ?disabled=${this.running || !this.selectedTeam.coordinatorId}>
              ${this.running ? "Running..." : "Run on Team"}
            </button>
            ${!this.selectedTeam.coordinatorId ? html`<span style="font-size:10px;color:var(--yellow)">Set a coordinator first</span>` : ""}
          </div>
          ${this.taskResult ? html`<div class="output">${this.taskResult}</div>` : ""}

          <h3>Messages</h3>
          <div class="msg-list">
            ${this.messages.slice(-20).reverse().map((m) => html`
              <div class="msg-item">
                <span class="msg-type">${m.type}</span>
                <span class="msg-from">${this.getAgentName(m.from)}</span>
                -> <span class="msg-to">${m.to === "*" ? "all" : this.getAgentName(m.to)}</span>:
                ${m.content.slice(0, 150)}${m.content.length > 150 ? "..." : ""}
              </div>
            `)}
            ${this.messages.length === 0 ? html`<div style="font-size:10px;color:var(--text-dim)">No messages yet</div>` : ""}
          </div>
        </div>
      ` : ""}
    `;
  }
}
