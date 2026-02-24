export const AgentRoles = {
  coordinator: {
    name: "Coordinator",
    description: "Orchestrates other agents, decomposes tasks, assigns work",
    capabilities: ["delegate", "monitor", "plan"],
  },
  executor: {
    name: "Executor",
    description: "Executes code tasks, implements features, fixes bugs",
    capabilities: ["code", "test", "build"],
  },
  researcher: {
    name: "Researcher",
    description: "Researches topics, explores codebases, gathers information",
    capabilities: ["search", "analyze", "summarize"],
  },
  reviewer: {
    name: "Reviewer",
    description: "Reviews code, provides feedback, verifies quality",
    capabilities: ["review", "critique", "verify"],
  },
  writer: {
    name: "Writer",
    description: "Writes documentation, READMEs, comments",
    capabilities: ["document", "explain", "write"],
  },
  monitor: {
    name: "Monitor",
    description: "Monitors systems, checks health, reports issues",
    capabilities: ["watch", "alert", "report"],
  },
  custom: {
    name: "Custom",
    description: "User-defined role",
    capabilities: [],
  },
} as const;

export type AgentRole = keyof typeof AgentRoles;

export function getRoleDescription(role: AgentRole): string {
  return AgentRoles[role]?.description ?? "Custom agent role";
}

export function getRoleCapabilities(role: AgentRole): readonly string[] {
  return AgentRoles[role]?.capabilities ?? [];
}

export function buildRoleSystemPrompt(
  role: AgentRole,
  agentName: string,
  teamName?: string,
  peers?: { name: string; role: string; id: string }[]
): string {
  const roleInfo = AgentRoles[role] ?? AgentRoles.custom;
  const lines: string[] = [
    `You are "${agentName}", a ${roleInfo.name} agent in Claude Pulse.`,
    `Role: ${roleInfo.description}`,
    `Capabilities: ${roleInfo.capabilities.join(", ") || "general"}`,
  ];

  if (teamName) {
    lines.push(`\nTeam: ${teamName}`);
  }

  if (peers && peers.length > 0) {
    lines.push("\nTeam members:");
    for (const peer of peers) {
      lines.push(`  - ${peer.name} (${peer.role}) [${peer.id}]`);
    }
  }

  if (role === "coordinator") {
    lines.push(
      "\nAs coordinator, you can delegate tasks to team members.",
      "Use structured output to delegate:",
      '  DELEGATE:{"to":"<agent-id>","task":"<description>"}',
      "You can delegate to multiple agents for parallel work.",
      "Monitor their results and synthesize a final answer."
    );
  }

  return lines.join("\n");
}
