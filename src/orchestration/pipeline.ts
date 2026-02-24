import { nanoid } from "nanoid";
import { EventEmitter } from "node:events";
import { AgentManager } from "../agents/manager.js";
import type { AgentRunLog } from "../agents/types.js";

export interface PipelineStep {
  agentId: string;
  promptTemplate: string; // Can use {{prev}} for previous output
  name?: string;
}

export interface Pipeline {
  id: string;
  name: string;
  description: string;
  steps: PipelineStep[];
  createdAt: number;
}

export interface PipelineRun {
  id: string;
  pipelineId: string;
  status: "pending" | "running" | "completed" | "failed";
  currentStep: number;
  results: PipelineStepResult[];
  startedAt: number;
  completedAt: number | null;
  initialInput: string;
  finalOutput: string | null;
  error: string | null;
}

export interface PipelineStepResult {
  stepIndex: number;
  agentId: string;
  prompt: string;
  response: string;
  exitCode: number | null;
  startedAt: number;
  completedAt: number;
}

export interface PipelineEvent {
  type: "pipeline:start" | "pipeline:step" | "pipeline:complete" | "pipeline:error";
  pipelineId: string;
  runId: string;
  timestamp: number;
  data?: unknown;
}

export class PipelineManager extends EventEmitter {
  private pipelines = new Map<string, Pipeline>();
  private runs: PipelineRun[] = [];
  private static instance: PipelineManager | null = null;

  static getInstance(): PipelineManager {
    if (!PipelineManager.instance) {
      PipelineManager.instance = new PipelineManager();
    }
    return PipelineManager.instance;
  }

  createPipeline(name: string, steps: PipelineStep[], description = ""): Pipeline {
    const id = nanoid(8);
    const pipeline: Pipeline = {
      id,
      name,
      description,
      steps,
      createdAt: Date.now(),
    };
    this.pipelines.set(id, pipeline);
    return pipeline;
  }

  getPipeline(id: string): Pipeline | null {
    return this.pipelines.get(id) ?? null;
  }

  getAllPipelines(): Pipeline[] {
    return Array.from(this.pipelines.values());
  }

  removePipeline(id: string): boolean {
    return this.pipelines.delete(id);
  }

  async executePipeline(pipelineId: string, input: string): Promise<PipelineRun> {
    const pipeline = this.pipelines.get(pipelineId);
    if (!pipeline) throw new Error(`Pipeline ${pipelineId} not found`);

    const runId = nanoid(8);
    const run: PipelineRun = {
      id: runId,
      pipelineId,
      status: "running",
      currentStep: 0,
      results: [],
      startedAt: Date.now(),
      completedAt: null,
      initialInput: input,
      finalOutput: null,
      error: null,
    };
    this.runs.push(run);

    this.emitEvent({
      type: "pipeline:start",
      pipelineId,
      runId,
      timestamp: Date.now(),
      data: { input, steps: pipeline.steps.length },
    });

    const mgr = AgentManager.getInstance();
    let prevOutput = input;

    for (let i = 0; i < pipeline.steps.length; i++) {
      const step = pipeline.steps[i];
      run.currentStep = i;

      // Build prompt with template substitution
      let prompt = step.promptTemplate
        .replace(/\{\{prev\}\}/g, prevOutput)
        .replace(/\{\{input\}\}/g, input)
        .replace(/\{\{step\}\}/g, String(i + 1))
        .replace(/\{\{total\}\}/g, String(pipeline.steps.length));

      this.emitEvent({
        type: "pipeline:step",
        pipelineId,
        runId,
        timestamp: Date.now(),
        data: { step: i, agentId: step.agentId, name: step.name },
      });

      const stepStart = Date.now();
      try {
        const log = await mgr.runTask(step.agentId, prompt);
        if (!log) {
          throw new Error(`Agent ${step.agentId} not found or busy`);
        }

        const result: PipelineStepResult = {
          stepIndex: i,
          agentId: step.agentId,
          prompt,
          response: log.response,
          exitCode: log.exitCode,
          startedAt: stepStart,
          completedAt: Date.now(),
        };
        run.results.push(result);
        prevOutput = log.response;

        if (log.exitCode !== 0 && log.exitCode !== null) {
          throw new Error(`Step ${i} failed with exit code ${log.exitCode}`);
        }
      } catch (err) {
        run.status = "failed";
        run.error = err instanceof Error ? err.message : String(err);
        run.completedAt = Date.now();

        this.emitEvent({
          type: "pipeline:error",
          pipelineId,
          runId,
          timestamp: Date.now(),
          data: { step: i, error: run.error },
        });
        return run;
      }
    }

    run.status = "completed";
    run.finalOutput = prevOutput;
    run.completedAt = Date.now();

    this.emitEvent({
      type: "pipeline:complete",
      pipelineId,
      runId,
      timestamp: Date.now(),
      data: { output: prevOutput.slice(0, 500) },
    });

    return run;
  }

  getRuns(pipelineId?: string, limit = 50): PipelineRun[] {
    let runs = this.runs;
    if (pipelineId) {
      runs = runs.filter((r) => r.pipelineId === pipelineId);
    }
    return runs.slice(-limit);
  }

  private emitEvent(event: PipelineEvent): void {
    this.emit("pipeline-event", event);
  }
}
