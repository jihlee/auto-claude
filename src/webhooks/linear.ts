import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { AgentManager } from "../agents/manager.js";
import { ProjectManager } from "../projects/manager.js";

/**
 * Linear webhook payload types (subset).
 * See: https://developers.linear.app/docs/graphql/webhooks
 */
export interface LinearWebhookPayload {
  action: "create" | "update" | "remove";
  type: "Issue" | "Comment" | "Project" | "Cycle";
  createdAt: string;
  data: {
    id: string;
    title?: string;
    description?: string;
    state?: { name: string; type: string };
    team?: { key: string; name: string };
    labels?: { nodes: { name: string }[] };
    assignee?: { name: string; email: string };
    priority?: number;
    url?: string;
    identifier?: string;
    // Comment-specific
    body?: string;
    issue?: { id: string; title: string; identifier: string };
  };
  url?: string;
}

/**
 * Build a prompt from a Linear webhook event for an agent to process.
 */
function buildLinearPrompt(payload: LinearWebhookPayload): string {
  const { action, type, data } = payload;
  const lines: string[] = [
    `[Linear Webhook] ${action.toUpperCase()} ${type}`,
    "",
  ];

  if (type === "Issue") {
    lines.push(`Issue: ${data.identifier ?? data.id} - ${data.title ?? "Untitled"}`);
    if (data.url) lines.push(`URL: ${data.url}`);
    if (data.state) lines.push(`Status: ${data.state.name} (${data.state.type})`);
    if (data.team) lines.push(`Team: ${data.team.name} (${data.team.key})`);
    if (data.priority !== undefined) {
      const priorities = ["No priority", "Urgent", "High", "Medium", "Low"];
      lines.push(`Priority: ${priorities[data.priority] ?? data.priority}`);
    }
    if (data.assignee) lines.push(`Assignee: ${data.assignee.name}`);
    if (data.labels?.nodes?.length) {
      lines.push(`Labels: ${data.labels.nodes.map((l) => l.name).join(", ")}`);
    }
    if (data.description) {
      lines.push("", "Description:", data.description.slice(0, 2000));
    }
  } else if (type === "Comment") {
    if (data.issue) {
      lines.push(`On issue: ${data.issue.identifier} - ${data.issue.title}`);
    }
    if (data.body) {
      lines.push("", "Comment:", data.body.slice(0, 2000));
    }
  }

  lines.push(
    "",
    "---",
    "",
    "Process this Linear event. If it requires action (e.g., a new issue assigned, a bug report, a task),",
    "analyze it and take appropriate action. If no action is needed, acknowledge and summarize briefly.",
  );

  return lines.join("\n");
}

/**
 * Check if a webhook payload matches a project's Linear filter config.
 */
function matchesProjectFilter(
  payload: LinearWebhookPayload,
  project: ReturnType<typeof ProjectManager.prototype.getProject>
): boolean {
  if (!project?.linear.enabled) return false;

  // Filter by team key
  if (project.linear.teamKey && payload.data.team) {
    if (payload.data.team.key !== project.linear.teamKey) return false;
  }

  // Filter by labels
  if (project.linear.labels.length > 0 && payload.data.labels?.nodes) {
    const issueLabels = payload.data.labels.nodes.map((l) => l.name.toLowerCase());
    const hasMatch = project.linear.labels.some((filterLabel) =>
      issueLabels.includes(filterLabel.toLowerCase())
    );
    if (!hasMatch) return false;
  }

  return true;
}

/**
 * Express handler for Linear webhook endpoint.
 * POST /api/webhooks/linear
 */
function verifyLinearSignature(req: Request): boolean {
  const secret = process.env.LINEAR_WEBHOOK_SECRET;
  if (!secret) return false;
  const signature = req.headers["linear-signature"] as string | undefined;
  if (!signature) return false;
  const body = (req as any).rawBody as Buffer | undefined;
  if (!body) return false;
  const expected = createHmac("sha256", secret).update(body).digest("hex");
  try {
    return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

export function handleLinearWebhook(req: Request, res: Response): void {
  // Verify webhook signature when LINEAR_WEBHOOK_SECRET is set
  if (process.env.LINEAR_WEBHOOK_SECRET) {
    if (!verifyLinearSignature(req)) {
      res.status(401).json({ error: "Invalid webhook signature" });
      return;
    }
  }

  const payload = req.body as LinearWebhookPayload;

  if (!payload || !payload.action || !payload.type) {
    res.status(400).json({ error: "Invalid webhook payload" });
    return;
  }

  // Only process Issue and Comment events
  if (payload.type !== "Issue" && payload.type !== "Comment") {
    res.status(200).json({ status: "ignored", reason: `Unhandled type: ${payload.type}` });
    return;
  }

  const projectMgr = ProjectManager.getInstance();
  const agentMgr = AgentManager.getInstance();
  const prompt = buildLinearPrompt(payload);

  // Find matching projects
  const projects = projectMgr.getAllProjects();
  const matchedProjects = projects.filter((p) => matchesProjectFilter(payload, p));

  if (matchedProjects.length === 0) {
    // If no project-specific match, try to find any project with Linear enabled
    const anyLinear = projects.find(
      (p) => p.linear.enabled && p.linear.handlerAgentId
    );
    if (anyLinear?.linear.handlerAgentId) {
      matchedProjects.push(anyLinear);
    }
  }

  if (matchedProjects.length === 0) {
    res.status(200).json({
      status: "no_handler",
      reason: "No project configured to handle Linear webhooks",
    });
    return;
  }

  // Dispatch to handler agents asynchronously
  const dispatched: { projectId: string; agentId: string }[] = [];

  for (const project of matchedProjects) {
    const handlerAgentId = project.linear.handlerAgentId;
    if (!handlerAgentId) continue;

    const agent = agentMgr.getAgent(handlerAgentId);
    if (!agent) continue;
    if (agent.status === "running" || agent.status === "heartbeat") continue;

    dispatched.push({ projectId: project.id, agentId: handlerAgentId });

    // Run asynchronously - don't await
    agentMgr.runTask(handlerAgentId, prompt).catch((err) => {
      console.error(
        `[linear-webhook] Failed to dispatch to agent ${handlerAgentId}:`,
        err instanceof Error ? err.message : String(err)
      );
    });
  }

  res.status(200).json({
    status: "dispatched",
    event: `${payload.action} ${payload.type}`,
    dispatched,
  });
}
