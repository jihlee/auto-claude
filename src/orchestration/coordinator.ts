import { AgentManager } from "../agents/manager.js";
import { MessageStore } from "../messaging/store.js";
import { SharedMemory } from "../memory/shared-store.js";
import { TeamManager } from "./team.js";
import { buildRoleSystemPrompt, type AgentRole } from "../agents/roles.js";
import { parseDirectives, routeDirectives } from "../messaging/router.js";
import { refreshAgentRegistry } from "../agents/discovery.js";

/**
 * Runs a coordinated multi-agent task.
 *
 * 1. Picks or creates a coordinator agent for the team
 * 2. Injects team context (members, roles, shared memory) into the prompt
 * 3. Runs the coordinator, which can DELEGATE: to team members
 * 4. Processes delegation results and re-runs coordinator for synthesis
 * 5. Returns final coordinated result
 */
export async function runCoordinatedTask(
  teamId: string,
  task: string,
  options?: { maxRounds?: number }
): Promise<{ response: string; rounds: number; delegations: number }> {
  const teamMgr = TeamManager.getInstance();
  const agentMgr = AgentManager.getInstance();
  const msgStore = MessageStore.getInstance();
  const sharedMem = SharedMemory.getInstance();
  const maxRounds = options?.maxRounds ?? 5;

  const team = teamMgr.getTeam(teamId);
  if (!team) throw new Error(`Team ${teamId} not found`);
  if (!team.coordinatorId) throw new Error(`Team ${teamId} has no coordinator`);

  const coordinator = agentMgr.getAgent(team.coordinatorId);
  if (!coordinator) throw new Error(`Coordinator agent ${team.coordinatorId} not found`);

  // Refresh agent registry so all agents can see each other
  refreshAgentRegistry();

  // Build team context
  const members = teamMgr.getTeamMembers(teamId);
  const peerList = members
    .filter((m) => m.config.id !== team.coordinatorId)
    .map((m) => ({
      name: m.config.name,
      role: (m.config as any).role ?? "executor",
      id: m.config.id,
    }));

  const rolePrompt = buildRoleSystemPrompt(
    "coordinator",
    coordinator.config.name,
    team.name,
    peerList
  );

  const memoryContext = sharedMem.buildContextSummary();

  let prompt = [
    rolePrompt,
    "",
    memoryContext ? memoryContext + "\n" : "",
    "---",
    "",
    "[TASK]",
    task,
    "",
    "Decompose this task and delegate subtasks to your team members using DELEGATE: directives.",
    "If you can answer directly without delegation, do so.",
    "After receiving delegation results, synthesize a final answer.",
  ].join("\n");

  let totalDelegations = 0;
  let finalResponse = "";

  for (let round = 0; round < maxRounds; round++) {
    const log = await agentMgr.runTask(team.coordinatorId!, prompt);
    if (!log) throw new Error("Coordinator failed to run");

    finalResponse = log.response;

    // Parse directives from coordinator output
    const directives = parseDirectives(log.response);
    const delegations = directives.filter((d) => d.type === "delegate");

    // Process all directives (messages, memory ops, etc.)
    await routeDirectives(team.coordinatorId!, directives);

    totalDelegations += delegations.length;

    if (delegations.length === 0) {
      // No more delegations - coordinator is done
      break;
    }

    // Wait for delegation results
    // Give agents time to complete (poll for results)
    const delegationIds: string[] = [];
    for (const d of delegations) {
      const { to, task: delegatedTask } = d.payload as { to: string; task: string };
      const inbox = msgStore.getInbox(team.coordinatorId!);
      const recent = inbox.filter(
        (m) => m.type === "result" && m.from === to
      );
      if (recent.length > 0) {
        delegationIds.push(recent[recent.length - 1].id);
      }
    }

    // Wait for results to come back (with timeout)
    await waitForDelegationResults(team.coordinatorId!, delegations.length, 300_000);

    // Collect results
    const results = msgStore
      .getInbox(team.coordinatorId!)
      .filter((m) => m.type === "result" && m.status !== "processed");

    if (results.length === 0) {
      break; // No results came back
    }

    // Build follow-up prompt with results
    const resultSummaries = results.map(
      (r) => `[Result from ${r.from}]\n${r.content}`
    );

    // Mark results as processed
    for (const r of results) {
      msgStore.markProcessed(r.id);
    }

    prompt = [
      rolePrompt,
      "",
      "---",
      "",
      `[ORIGINAL TASK]`,
      task,
      "",
      `[DELEGATION RESULTS - Round ${round + 1}]`,
      ...resultSummaries,
      "",
      "Synthesize these results into a final answer.",
      "If more work is needed, you can delegate again.",
      "Otherwise, provide your final response.",
    ].join("\n");
  }

  // Store final result in shared memory
  sharedMem.set(
    `task:${teamId}:latest`,
    finalResponse.slice(0, 1000),
    team.coordinatorId!
  );

  return {
    response: finalResponse,
    rounds: Math.min(maxRounds, totalDelegations > 0 ? 2 : 1),
    delegations: totalDelegations,
  };
}

/**
 * Wait for delegation results to arrive in the coordinator's inbox.
 */
async function waitForDelegationResults(
  coordinatorId: string,
  expectedCount: number,
  timeoutMs: number
): Promise<void> {
  const msgStore = MessageStore.getInstance();
  const start = Date.now();
  const pollInterval = 2000;

  while (Date.now() - start < timeoutMs) {
    const results = msgStore
      .getInbox(coordinatorId)
      .filter((m) => m.type === "result" && m.status === "pending");

    if (results.length >= expectedCount) return;

    await new Promise((resolve) => setTimeout(resolve, pollInterval));
  }
}
