import { AgentManager } from "../agents/manager.js";
import { MessageStore } from "../messaging/store.js";
import { SharedMemory } from "../memory/shared-store.js";
import { ProjectManager } from "../projects/manager.js";
import { buildRoleSystemPrompt, type AgentRole } from "../agents/roles.js";
import { parseDirectives, routeDirectives } from "../messaging/router.js";
import { refreshAgentRegistry } from "../agents/discovery.js";

/**
 * Runs a coordinated multi-agent task within a project.
 *
 * 1. Picks a coordinator agent (first agent in project, or explicit)
 * 2. Injects project context (members, roles, shared memory) into the prompt
 * 3. Runs the coordinator, which can DELEGATE: to project members
 * 4. Processes delegation results and re-runs coordinator for synthesis
 * 5. Returns final coordinated result
 */
export async function runCoordinatedTask(
  projectId: string,
  task: string,
  options?: { maxRounds?: number; coordinatorId?: string }
): Promise<{ response: string; rounds: number; delegations: number }> {
  const projectMgr = ProjectManager.getInstance();
  const agentMgr = AgentManager.getInstance();
  const msgStore = MessageStore.getInstance();
  const sharedMem = SharedMemory.getInstance();
  const maxRounds = options?.maxRounds ?? 5;

  const project = projectMgr.getProject(projectId);
  if (!project) throw new Error(`Project ${projectId} not found`);

  // Find coordinator - use explicit or find first coordinator-role agent, or first agent
  let coordinatorId = options?.coordinatorId;
  if (!coordinatorId) {
    const members = projectMgr.getProjectAgents(projectId);
    const coordinator = members.find((m) => m.config.role === "coordinator");
    coordinatorId = coordinator?.config.id ?? members[0]?.config.id;
  }
  if (!coordinatorId) throw new Error(`Project ${projectId} has no agents`);

  const coordinator = agentMgr.getAgent(coordinatorId);
  if (!coordinator) throw new Error(`Coordinator agent ${coordinatorId} not found`);

  // Refresh agent registry so all agents can see each other
  refreshAgentRegistry();

  // Build project context
  const members = projectMgr.getProjectAgents(projectId);
  const peerList = members
    .filter((m) => m.config.id !== coordinatorId)
    .map((m) => ({
      name: m.config.name,
      role: (m.config as any).role ?? "executor",
      id: m.config.id,
    }));

  const rolePrompt = buildRoleSystemPrompt(
    "coordinator",
    coordinator.config.name,
    project.name,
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
    "Decompose this task and delegate subtasks to your project members using DELEGATE: directives.",
    "If you can answer directly without delegation, do so.",
    "After receiving delegation results, synthesize a final answer.",
  ].join("\n");

  let totalDelegations = 0;
  let finalResponse = "";

  for (let round = 0; round < maxRounds; round++) {
    const log = await agentMgr.runTask(coordinatorId!, prompt);
    if (!log) throw new Error("Coordinator failed to run");

    finalResponse = log.response;

    // Parse directives from coordinator output
    const directives = parseDirectives(log.response);
    const delegations = directives.filter((d) => d.type === "delegate");

    // Process all directives (messages, memory ops, etc.)
    await routeDirectives(coordinatorId!, directives);

    totalDelegations += delegations.length;

    if (delegations.length === 0) {
      // No more delegations - coordinator is done
      break;
    }

    // Wait for delegation results
    await waitForDelegationResults(coordinatorId!, delegations.length, 300_000);

    // Collect results
    const results = msgStore
      .getInbox(coordinatorId!)
      .filter((m) => m.type === "result" && m.status !== "processed");

    if (results.length === 0) {
      break;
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
    `task:${projectId}:latest`,
    finalResponse.slice(0, 1000),
    coordinatorId!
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
