import { nanoid } from "nanoid";
import { EventEmitter } from "node:events";
import { AgentManager } from "../agents/manager.js";
import type { AgentState } from "../agents/types.js";

export interface Team {
  id: string;
  name: string;
  description: string;
  coordinatorId: string | null; // Agent ID of the coordinator
  memberIds: string[];
  createdAt: number;
  status: "active" | "idle" | "disbanded";
}

export interface TeamEvent {
  type: "team:created" | "team:updated" | "team:disbanded" | "team:member:added" | "team:member:removed";
  teamId: string;
  timestamp: number;
  data?: unknown;
}

export class TeamManager extends EventEmitter {
  private teams = new Map<string, Team>();
  private static instance: TeamManager | null = null;

  static getInstance(): TeamManager {
    if (!TeamManager.instance) {
      TeamManager.instance = new TeamManager();
    }
    return TeamManager.instance;
  }

  createTeam(name: string, description = ""): Team {
    const id = nanoid(8);
    const team: Team = {
      id,
      name,
      description,
      coordinatorId: null,
      memberIds: [],
      createdAt: Date.now(),
      status: "active",
    };
    this.teams.set(id, team);
    this.emitEvent({ type: "team:created", teamId: id, timestamp: Date.now(), data: team });
    return team;
  }

  getTeam(teamId: string): Team | null {
    return this.teams.get(teamId) ?? null;
  }

  getAllTeams(): Team[] {
    return Array.from(this.teams.values());
  }

  addMember(teamId: string, agentId: string): boolean {
    const team = this.teams.get(teamId);
    if (!team) return false;
    if (team.memberIds.includes(agentId)) return false;

    team.memberIds.push(agentId);

    // Update agent config with team
    const mgr = AgentManager.getInstance();
    mgr.updateAgentConfig(agentId, { team: teamId } as any);

    this.emitEvent({
      type: "team:member:added",
      teamId,
      timestamp: Date.now(),
      data: { agentId },
    });
    return true;
  }

  removeMember(teamId: string, agentId: string): boolean {
    const team = this.teams.get(teamId);
    if (!team) return false;

    const idx = team.memberIds.indexOf(agentId);
    if (idx === -1) return false;

    team.memberIds.splice(idx, 1);
    if (team.coordinatorId === agentId) {
      team.coordinatorId = null;
    }

    const mgr = AgentManager.getInstance();
    mgr.updateAgentConfig(agentId, { team: undefined } as any);

    this.emitEvent({
      type: "team:member:removed",
      teamId,
      timestamp: Date.now(),
      data: { agentId },
    });
    return true;
  }

  setCoordinator(teamId: string, agentId: string): boolean {
    const team = this.teams.get(teamId);
    if (!team) return false;
    if (!team.memberIds.includes(agentId)) {
      this.addMember(teamId, agentId);
    }
    team.coordinatorId = agentId;
    this.emitEvent({
      type: "team:updated",
      teamId,
      timestamp: Date.now(),
      data: { coordinatorId: agentId },
    });
    return true;
  }

  disbandTeam(teamId: string): boolean {
    const team = this.teams.get(teamId);
    if (!team) return false;
    team.status = "disbanded";
    this.emitEvent({ type: "team:disbanded", teamId, timestamp: Date.now() });
    this.teams.delete(teamId);
    return true;
  }

  getTeamMembers(teamId: string): AgentState[] {
    const team = this.teams.get(teamId);
    if (!team) return [];
    const mgr = AgentManager.getInstance();
    return team.memberIds
      .map((id) => mgr.getAgent(id))
      .filter((a): a is AgentState => a !== null);
  }

  getAgentTeam(agentId: string): Team | null {
    for (const team of this.teams.values()) {
      if (team.memberIds.includes(agentId)) return team;
    }
    return null;
  }

  private emitEvent(event: TeamEvent): void {
    this.emit("team-event", event);
  }
}
