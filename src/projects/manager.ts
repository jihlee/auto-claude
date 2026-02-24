import { nanoid } from "nanoid";
import { EventEmitter } from "node:events";
import { AgentManager } from "../agents/manager.js";
import type { AgentState } from "../agents/types.js";
import {
  loadConfig,
  addProject as addProjectToConfig,
  removeProject as removeProjectFromConfig,
  updateProject as updateProjectInConfig,
  updateAgent,
} from "../config/store.js";
import type { ProjectConfig } from "../config/schema.js";

export interface ProjectEvent {
  type:
    | "project:created"
    | "project:updated"
    | "project:removed"
    | "project:agent:linked"
    | "project:agent:unlinked";
  projectId: string;
  timestamp: number;
  data?: unknown;
}

export class ProjectManager extends EventEmitter {
  private projects = new Map<string, ProjectConfig>();
  private static instance: ProjectManager | null = null;

  static getInstance(): ProjectManager {
    if (!ProjectManager.instance) {
      ProjectManager.instance = new ProjectManager();
    }
    return ProjectManager.instance;
  }

  initialize(): void {
    const config = loadConfig();
    for (const project of config.projects) {
      this.projects.set(project.id, project);
    }
  }

  createProject(input: {
    name: string;
    description?: string;
    githubRepo?: string;
    localPath?: string;
  }): ProjectConfig {
    const id = nanoid(8);
    const now = new Date().toISOString();
    const project: ProjectConfig = {
      id,
      name: input.name,
      description: input.description ?? "",
      githubRepo: input.githubRepo,
      localPath: input.localPath,
      agentIds: [],
      linear: { enabled: false, labels: [] },
      createdAt: now,
    };

    addProjectToConfig(project);
    this.projects.set(id, project);
    this.emitEvent({
      type: "project:created",
      projectId: id,
      timestamp: Date.now(),
      data: project,
    });
    return project;
  }

  getProject(projectId: string): ProjectConfig | null {
    return this.projects.get(projectId) ?? null;
  }

  getAllProjects(): ProjectConfig[] {
    return Array.from(this.projects.values());
  }

  updateProject(
    projectId: string,
    updates: Partial<ProjectConfig>
  ): ProjectConfig | null {
    const project = this.projects.get(projectId);
    if (!project) return null;

    const updated = updateProjectInConfig(projectId, updates);
    if (!updated) return null;

    this.projects.set(projectId, updated);
    this.emitEvent({
      type: "project:updated",
      projectId,
      timestamp: Date.now(),
      data: updated,
    });
    return updated;
  }

  removeProject(projectId: string): boolean {
    const removed = removeProjectFromConfig(projectId);
    if (!removed) return false;

    // Unlink all agents
    const project = this.projects.get(projectId);
    if (project) {
      const mgr = AgentManager.getInstance();
      for (const agentId of project.agentIds) {
        mgr.updateAgentConfig(agentId, { projectId: undefined } as any);
      }
    }

    this.projects.delete(projectId);
    this.emitEvent({
      type: "project:removed",
      projectId,
      timestamp: Date.now(),
    });
    return true;
  }

  linkAgent(projectId: string, agentId: string): boolean {
    const project = this.projects.get(projectId);
    if (!project) return false;
    if (project.agentIds.includes(agentId)) return false;

    // Unlink from any other project first
    for (const [pid, p] of this.projects) {
      if (p.agentIds.includes(agentId)) {
        p.agentIds = p.agentIds.filter((id) => id !== agentId);
        updateProjectInConfig(pid, { agentIds: p.agentIds });
      }
    }

    project.agentIds.push(agentId);
    updateProjectInConfig(projectId, { agentIds: project.agentIds });

    // Update agent config
    const mgr = AgentManager.getInstance();
    mgr.updateAgentConfig(agentId, { projectId } as any);

    this.emitEvent({
      type: "project:agent:linked",
      projectId,
      timestamp: Date.now(),
      data: { agentId },
    });
    return true;
  }

  unlinkAgent(projectId: string, agentId: string): boolean {
    const project = this.projects.get(projectId);
    if (!project) return false;

    const idx = project.agentIds.indexOf(agentId);
    if (idx === -1) return false;

    project.agentIds.splice(idx, 1);
    updateProjectInConfig(projectId, { agentIds: project.agentIds });

    const mgr = AgentManager.getInstance();
    mgr.updateAgentConfig(agentId, { projectId: undefined } as any);

    this.emitEvent({
      type: "project:agent:unlinked",
      projectId,
      timestamp: Date.now(),
      data: { agentId },
    });
    return true;
  }

  getProjectAgents(projectId: string): AgentState[] {
    const project = this.projects.get(projectId);
    if (!project) return [];
    const mgr = AgentManager.getInstance();
    return project.agentIds
      .map((id) => mgr.getAgent(id))
      .filter((a): a is AgentState => a !== null);
  }

  getAgentProject(agentId: string): ProjectConfig | null {
    for (const project of this.projects.values()) {
      if (project.agentIds.includes(agentId)) return project;
    }
    return null;
  }

  /**
   * Find project by GitHub repo URL or slug.
   */
  findByGithubRepo(repo: string): ProjectConfig | null {
    const normalized = repo.replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "");
    for (const project of this.projects.values()) {
      if (!project.githubRepo) continue;
      const projectRepo = project.githubRepo
        .replace(/^https?:\/\/github\.com\//, "")
        .replace(/\.git$/, "");
      if (projectRepo === normalized) return project;
    }
    return null;
  }

  private emitEvent(event: ProjectEvent): void {
    this.emit("project-event", event);
  }
}
