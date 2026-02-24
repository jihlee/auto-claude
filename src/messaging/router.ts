import { AgentManager } from "../agents/manager.js";
import { MessageStore } from "./store.js";
import type { AgentMessage } from "./types.js";

/**
 * Parses agent CLI output for inter-agent commands.
 * Detects MESSAGE:, DELEGATE:, MEMORY_SET:, MEMORY_GET: directives.
 */
export interface ParsedDirective {
  type: "message" | "delegate" | "memory_set" | "memory_get";
  payload: Record<string, unknown>;
  raw: string;
}

const DIRECTIVE_PATTERN = /^(MESSAGE|DELEGATE|MEMORY_SET|MEMORY_GET):(\{.*\})$/gm;

export function parseDirectives(output: string): ParsedDirective[] {
  const directives: ParsedDirective[] = [];
  let match;

  // Reset regex
  DIRECTIVE_PATTERN.lastIndex = 0;

  while ((match = DIRECTIVE_PATTERN.exec(output)) !== null) {
    try {
      const type = match[1].toLowerCase().replace("_", "_") as ParsedDirective["type"];
      const payload = JSON.parse(match[2]);
      directives.push({
        type: type === "message" ? "message" : type === "delegate" ? "delegate" : type as ParsedDirective["type"],
        payload,
        raw: match[0],
      });
    } catch {
      // Skip malformed JSON
    }
  }

  return directives;
}

/**
 * Routes parsed directives to the appropriate system.
 * Called after each agent CLI run completes.
 */
export async function routeDirectives(
  fromAgentId: string,
  directives: ParsedDirective[]
): Promise<void> {
  const msgStore = MessageStore.getInstance();
  const agentMgr = AgentManager.getInstance();

  for (const directive of directives) {
    switch (directive.type) {
      case "message": {
        const { to, content } = directive.payload as { to: string; content: string };
        if (to && content) {
          msgStore.send(fromAgentId, to, content, "message");
        }
        break;
      }

      case "delegate": {
        const { to, task } = directive.payload as { to: string; task: string };
        if (to && task) {
          // Create delegation message
          const delegationMsg = msgStore.send(
            fromAgentId,
            to,
            task,
            "delegation",
            { delegatedBy: fromAgentId }
          );

          // Execute the delegation asynchronously
          executeDelegation(to, delegationMsg).catch((err) => {
            console.error(`[router] Delegation to ${to} failed:`, err);
          });
        }
        break;
      }

      case "memory_set": {
        const { key, value } = directive.payload as { key: string; value: string };
        if (key !== undefined && value !== undefined) {
          // Import dynamically to avoid circular deps
          const { SharedMemory } = await import("../memory/shared-store.js");
          SharedMemory.getInstance().set(key, value, fromAgentId);
        }
        break;
      }

      case "memory_get": {
        const { key } = directive.payload as { key: string };
        if (key) {
          const { SharedMemory } = await import("../memory/shared-store.js");
          const value = SharedMemory.getInstance().get(key);
          // Send result back to the requesting agent as a message
          msgStore.send(
            "system",
            fromAgentId,
            `MEMORY[${key}]=${value !== undefined ? JSON.stringify(value) : "undefined"}`,
            "message",
            { memoryKey: key, memoryValue: value }
          );
        }
        break;
      }
    }
  }
}

/**
 * Executes a delegated task on the target agent.
 */
async function executeDelegation(
  targetAgentId: string,
  delegation: AgentMessage
): Promise<void> {
  const agentMgr = AgentManager.getInstance();
  const msgStore = MessageStore.getInstance();
  const agent = agentMgr.getAgent(targetAgentId);

  if (!agent) {
    msgStore.send("system", delegation.from, `Delegation failed: agent ${targetAgentId} not found`, "result", undefined, delegation.id);
    return;
  }

  try {
    msgStore.markRead(delegation.id);

    // Build delegation prompt with context
    const prompt = [
      `[DELEGATED TASK from agent ${delegation.from}]`,
      "",
      delegation.content,
      "",
      "Complete this task and provide your result.",
    ].join("\n");

    const log = await agentMgr.runTask(targetAgentId, prompt);

    // Send result back to the delegating agent
    const resultContent = log?.response ?? "Task completed with no output";
    msgStore.send(
      targetAgentId,
      delegation.from,
      resultContent,
      "result",
      { delegationId: delegation.id, exitCode: log?.exitCode },
      delegation.id
    );
    msgStore.markProcessed(delegation.id);
  } catch (err) {
    msgStore.send(
      targetAgentId,
      delegation.from,
      `Delegation failed: ${err instanceof Error ? err.message : String(err)}`,
      "result",
      { delegationId: delegation.id, error: true },
      delegation.id
    );
  }
}
