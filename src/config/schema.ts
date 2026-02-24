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
  team: z.string().optional(),
  capabilities: z.array(z.string()).default([]),
  workspace: z.string().optional(),
  heartbeat: HeartbeatConfigSchema.default({}),
  systemPrompt: z.string().optional(),
  maxConcurrent: z.number().min(1).default(1),
  timeoutMs: z.number().min(5000).default(300_000),
  claudeArgs: z.array(z.string()).default([]),
  createdAt: z.string().datetime().optional(),
});

export const GatewayConfigSchema = z.object({
  port: z.number().default(18888),
  host: z.string().default("127.0.0.1"),
  auth: z
    .object({
      token: z.string().optional(),
    })
    .default({}),
});

export const AppConfigSchema = z.object({
  gateway: GatewayConfigSchema.default({}),
  agents: z.array(AgentConfigSchema).default([]),
});

export type AgentConfig = z.infer<typeof AgentConfigSchema>;
export type GatewayConfig = z.infer<typeof GatewayConfigSchema>;
export type AppConfig = z.infer<typeof AppConfigSchema>;
