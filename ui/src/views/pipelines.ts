import { LitElement, html, css } from "lit";
import { customElement, state } from "lit/decorators.js";
import { gateway } from "../gateway-client.js";

interface PipelineInfo {
  id: string;
  name: string;
  description: string;
  steps: { agentId: string; promptTemplate: string; name?: string }[];
  createdAt: number;
}

interface PipelineRunInfo {
  id: string;
  pipelineId: string;
  status: string;
  currentStep: number;
  results: any[];
  startedAt: number;
  completedAt: number | null;
  initialInput: string;
  finalOutput: string | null;
  error: string | null;
}

interface AgentInfo {
  id: string;
  name: string;
  role: string;
}

@customElement("pulse-pipelines")
export class PulsePipelines extends LitElement {
  @state() private pipelines: PipelineInfo[] = [];
  @state() private agents: AgentInfo[] = [];
  @state() private showCreateForm = false;
  @state() private selectedPipeline: PipelineInfo | null = null;
  @state() private runs: PipelineRunInfo[] = [];
  @state() private runInput = "";
  @state() private running = false;
  @state() private runResult: PipelineRunInfo | null = null;
  @state() private newSteps: { agentId: string; promptTemplate: string; name: string }[] = [];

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
    button.small { font-size: 10px; padding: 3px 8px; }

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
    textarea { min-height: 40px; resize: vertical; }

    .pipeline-list { display: flex; flex-direction: column; gap: 8px; }

    .pipeline-card {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 14px; cursor: pointer;
      transition: border-color 0.15s;
    }
    .pipeline-card:hover { border-color: var(--accent); }
    .pipeline-card.selected { border-color: var(--accent-light); }

    .pipeline-header { display: flex; justify-content: space-between; align-items: center; }
    .pipeline-name { font-size: 13px; font-weight: 600; }

    .steps-flow { display: flex; align-items: center; gap: 4px; margin-top: 8px; flex-wrap: wrap; }
    .step-badge {
      font-size: 10px; padding: 3px 8px; border-radius: 4px;
      background: var(--bg); border: 1px solid var(--border); color: var(--text-dim);
    }
    .step-arrow { color: var(--text-dim); font-size: 12px; }

    .step-editor {
      background: var(--bg); border: 1px solid var(--border);
      border-radius: 4px; padding: 10px; margin-bottom: 8px;
    }

    .detail-panel {
      background: var(--bg-card); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 16px; margin-top: 16px;
    }

    .output {
      background: var(--bg); border: 1px solid var(--border); border-radius: 4px;
      padding: 12px; margin-top: 10px; font-size: 11px; max-height: 300px;
      overflow-y: auto; white-space: pre-wrap; color: var(--text-dim);
    }

    .run-item {
      font-size: 11px; padding: 8px; background: var(--bg); border-radius: 4px;
      border: 1px solid var(--border); margin-bottom: 4px;
    }

    .empty { text-align: center; padding: 40px; color: var(--text-dim); font-size: 12px; }
  `;

  connectedCallback(): void {
    super.connectedCallback();
    this.fetchData();
    gateway.on("pipeline", () => this.fetchData());
  }

  private async fetchData(): Promise<void> {
    if (!gateway.connected) return;
    try {
      const [pipelines, agents] = await Promise.all([
        gateway.request("pipelines.list"),
        gateway.request("agents.list"),
      ]);
      this.pipelines = pipelines;
      this.agents = agents;
    } catch { /* retry */ }
  }

  private async fetchRuns(pipelineId: string): Promise<void> {
    try {
      this.runs = await gateway.request("pipelines.runs", { pipelineId });
    } catch { /* retry */ }
  }

  private addStep(): void {
    this.newSteps = [...this.newSteps, { agentId: this.agents[0]?.id ?? "", promptTemplate: "{{prev}}", name: `Step ${this.newSteps.length + 1}` }];
  }

  private removeStep(index: number): void {
    this.newSteps = this.newSteps.filter((_, i) => i !== index);
  }

  private async createPipeline(e: Event): Promise<void> {
    e.preventDefault();
    const form = this.shadowRoot!.querySelector("form") as HTMLFormElement;
    const data = new FormData(form);
    if (this.newSteps.length === 0) return;
    try {
      await gateway.request("pipelines.create", {
        name: (data.get("name") as string).trim(),
        description: (data.get("description") as string) || "",
        steps: this.newSteps,
      });
      this.showCreateForm = false;
      this.newSteps = [];
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async removePipeline(id: string): Promise<void> {
    if (!confirm("Remove this pipeline?")) return;
    try {
      await gateway.request("pipelines.remove", { pipelineId: id });
      this.selectedPipeline = null;
      this.fetchData();
    } catch (err) { console.error(err); }
  }

  private async runPipeline(): Promise<void> {
    if (!this.selectedPipeline || !this.runInput.trim() || this.running) return;
    this.running = true;
    this.runResult = null;
    try {
      this.runResult = await gateway.request("pipelines.run", {
        pipelineId: this.selectedPipeline.id,
        input: this.runInput,
      });
    } catch (err) {
      console.error(err);
    } finally {
      this.running = false;
      if (this.selectedPipeline) this.fetchRuns(this.selectedPipeline.id);
    }
  }

  private getAgentName(id: string): string {
    return this.agents.find((a) => a.id === id)?.name ?? id;
  }

  render() {
    return html`
      <div class="toolbar">
        <h2>Pipelines</h2>
        <button class="primary" @click=${() => { this.showCreateForm = !this.showCreateForm; if (this.showCreateForm && this.newSteps.length === 0) this.addStep(); }}>
          ${this.showCreateForm ? "Cancel" : "+ New Pipeline"}
        </button>
      </div>

      ${this.showCreateForm ? html`
        <form class="form" @submit=${this.createPipeline}>
          <div class="form-row">
            <label>Name</label>
            <input name="name" placeholder="research-then-code" required />
          </div>
          <div class="form-row">
            <label>Description</label>
            <input name="description" placeholder="Research a topic, then implement" />
          </div>

          <h3>Steps (output chains via {{prev}})</h3>
          ${this.newSteps.map((step, i) => html`
            <div class="step-editor">
              <div style="display:flex;gap:8px;margin-bottom:6px;align-items:center">
                <span style="font-size:10px;color:var(--text-dim)">Step ${i + 1}:</span>
                <input style="width:100px;flex:none" placeholder="Step name" .value=${step.name}
                  @input=${(e: Event) => { this.newSteps[i].name = (e.target as HTMLInputElement).value; this.requestUpdate(); }} />
                <select .value=${step.agentId}
                  @change=${(e: Event) => { this.newSteps[i].agentId = (e.target as HTMLSelectElement).value; this.requestUpdate(); }}>
                  ${this.agents.map((a) => html`<option value=${a.id} ?selected=${a.id === step.agentId}>${a.name} (${a.role})</option>`)}
                </select>
                <button type="button" class="danger small" @click=${() => this.removeStep(i)}>x</button>
              </div>
              <textarea placeholder="Prompt template. Use {{prev}} for previous step output, {{input}} for original input"
                .value=${step.promptTemplate}
                @input=${(e: Event) => { this.newSteps[i].promptTemplate = (e.target as HTMLTextAreaElement).value; this.requestUpdate(); }}></textarea>
            </div>
          `)}
          <div style="display:flex;gap:8px;justify-content:space-between">
            <button type="button" @click=${this.addStep}>+ Add Step</button>
            <button type="submit" class="primary" ?disabled=${this.newSteps.length === 0}>Create Pipeline</button>
          </div>
        </form>
      ` : ""}

      ${this.pipelines.length === 0 && !this.showCreateForm ? html`
        <div class="empty">No pipelines. Create one to chain agent outputs together.</div>
      ` : html`
        <div class="pipeline-list">
          ${this.pipelines.map((p) => html`
            <div class="pipeline-card ${this.selectedPipeline?.id === p.id ? "selected" : ""}"
                 @click=${() => { this.selectedPipeline = this.selectedPipeline?.id === p.id ? null : p; if (this.selectedPipeline) this.fetchRuns(p.id); }}>
              <div class="pipeline-header">
                <span class="pipeline-name">${p.name}</span>
                <span style="font-size:10px;color:var(--text-dim)">${p.steps.length} steps</span>
              </div>
              ${p.description ? html`<div style="font-size:11px;color:var(--text-dim);margin:4px 0">${p.description}</div>` : ""}
              <div class="steps-flow">
                ${p.steps.map((s, i) => html`
                  ${i > 0 ? html`<span class="step-arrow">-></span>` : ""}
                  <span class="step-badge">${s.name ?? this.getAgentName(s.agentId)}</span>
                `)}
              </div>
            </div>
          `)}
        </div>
      `}

      ${this.selectedPipeline ? html`
        <div class="detail-panel">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <h3>Pipeline: ${this.selectedPipeline.name}</h3>
            <button class="danger" @click=${() => this.removePipeline(this.selectedPipeline!.id)}>Remove</button>
          </div>

          <h3>Run Pipeline</h3>
          <textarea placeholder="Input for the pipeline..."
            .value=${this.runInput}
            @input=${(e: Event) => (this.runInput = (e.target as HTMLTextAreaElement).value)}></textarea>
          <div style="margin-top:8px">
            <button class="primary" @click=${this.runPipeline} ?disabled=${this.running}>
              ${this.running ? "Running..." : "Run"}
            </button>
          </div>

          ${this.runResult ? html`
            <div style="margin-top:10px">
              <div style="font-size:11px;color:var(--text-dim)">
                Status: ${this.runResult.status} | Steps: ${this.runResult.results.length}/${this.selectedPipeline.steps.length}
                ${this.runResult.error ? html` | <span style="color:var(--red)">${this.runResult.error}</span>` : ""}
              </div>
              ${this.runResult.finalOutput ? html`<div class="output">${this.runResult.finalOutput}</div>` : ""}
            </div>
          ` : ""}

          ${this.runs.length > 0 ? html`
            <h3>Run History</h3>
            ${this.runs.slice(-10).reverse().map((r) => html`
              <div class="run-item">
                <span style="color:${r.status === "completed" ? "var(--green)" : r.status === "failed" ? "var(--red)" : "var(--yellow)"}">${r.status}</span>
                | ${r.results.length} steps
                | ${r.completedAt ? `${((r.completedAt - r.startedAt) / 1000).toFixed(1)}s` : "running"}
                ${r.error ? html`<div style="color:var(--red);margin-top:4px">${r.error}</div>` : ""}
              </div>
            `)}
          ` : ""}
        </div>
      ` : ""}
    `;
  }
}
