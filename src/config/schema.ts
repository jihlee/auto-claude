import { z } from "zod";

export const HeartbeatConfigSchema = z.object({
  enabled: z.boolean().default(true),
  intervalMinutes: z.number().min(1).default(30),
  activeHours: z
    .object({
      start: z.number().min(0).max(23).default(8),
      end: z.number().min(0).max(23).default(22),
    })
    .optional(),
  prompt: z
    .string()
    .default(
      'Read HEARTBEAT.md if it exists in your workspace. Follow it strictly. Do not infer or repeat old tasks. If nothing needs attention, reply with exactly "HEARTBEAT_OK".'
    ),
});

export type HeartbeatConfig = z.infer<typeof HeartbeatConfigSchema>;

export const CronJobSchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean().default(true),
  intervalMinutes: z.number().min(1).default(30),
  activeHours: z
    .object({
      start: z.number().min(0).max(23).default(8),
      end: z.number().min(0).max(23).default(22),
    })
    .optional(),
  // The task description in markdown format - this is what gets sent to the agent
  taskMd: z.string().default(""),
  createdAt: z.string().datetime().optional(),
});

export type CronJob = z.infer<typeof CronJobSchema>;

export const AgentRoleSchema = z.enum([
  "coordinator",
  "executor",
  "researcher",
  "reviewer",
  "writer",
  "monitor",
  "custom",
]);

export const AgentConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
  model: z.string().default("sonnet"),
  role: AgentRoleSchema.default("custom"),
  projectId: z.string().optional(),
  capabilities: z.array(z.string()).default([]),
  workspace: z.string().optional(),
  heartbeat: HeartbeatConfigSchema.default({}),
  cronJobs: z.array(CronJobSchema).default([]),
  systemPrompt: z.string().optional(),
  maxConcurrent: z.number().min(1).default(1),
  timeoutMs: z.number().min(5000).default(300_000),
  claudeArgs: z.array(z.string()).default([]),
  createdAt: z.string().datetime().optional(),
  // Source of the agent: "config" for manually created, "claude" for discovered from ~/.claude/agents
  source: z.enum(["config", "claude"]).default("config"),
  // Original filename if sourced from ~/.claude/agents
  sourceFile: z.string().optional(),
});

export const ProjectConfigSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().default(""),
  // GitHub repository URL or slug (e.g., "owner/repo" or "https://github.com/owner/repo")
  githubRepo: z.string().optional(),
  // Local path to the project directory
  localPath: z.string().optional(),
  // Agent IDs assigned to this project
  agentIds: z.array(z.string()).default([]),
  // Linear webhook config for this project
  linear: z.object({
    enabled: z.boolean().default(false),
    // Which agent should handle Linear webhook events
    handlerAgentId: z.string().optional(),
    // Filter by Linear team key (e.g., "ENG")
    teamKey: z.string().optional(),
    // Filter by issue labels
    labels: z.array(z.string()).default([]),
  }).default({}),
  createdAt: z.string().datetime().optional(),
});

export const DiscordChannelBindingSchema = z.object({
  channelId: z.string(),
  agentId: z.string(),
  channelName: z.string().optional(),
});

export const DiscordConfigSchema = z.object({
  enabled: z.boolean().default(false),
  botToken: z.string().optional(),
  defaultAgentId: z.string().optional(),
  channelBindings: z.array(DiscordChannelBindingSchema).default([]),
  requireMention: z.boolean().default(true),
  allowedGuildIds: z.array(z.string()).default([]),
  allowedUserIds: z.array(z.string()).default([]),
});

export const GatewayConfigSchema = z.object({
  port: z.number().default(18888),
  host: z.string().default("0.0.0.0"),
  auth: z
    .object({
      token: z.string().optional(),
      username: z.string().optional(),
      passwordHash: z.string().optional(),
    })
    .default({}),
});

export const AppConfigSchema = z.object({
  gateway: GatewayConfigSchema.default({}),
  agents: z.array(AgentConfigSchema).default([]),
  projects: z.array(ProjectConfigSchema).default([]),
  discord: DiscordConfigSchema.default({}),
  // Path to discover Claude Code agent definitions (e.g., ~/.claude/agents)
  claudeAgentsPath: z.string().optional(),
});

export type AgentConfig = z.infer<typeof AgentConfigSchema>;
export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;
export type GatewayConfig = z.infer<typeof GatewayConfigSchema>;
export type DiscordConfig = z.infer<typeof DiscordConfigSchema>;
export type DiscordChannelBinding = z.infer<typeof DiscordChannelBindingSchema>;
export type AppConfig = z.infer<typeof AppConfigSchema>;
