import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { paths, ensureDirectories } from "./paths.js";
import { AppConfigSchema, type AppConfig, type AgentConfig } from "./schema.js";

let cachedConfig: AppConfig | null = null;

export function loadConfig(): AppConfig {
  ensureDirectories();

  if (!existsSync(paths.config)) {
    const defaultConfig = AppConfigSchema.parse({});
    saveConfig(defaultConfig);
    return defaultConfig;
  }

  const raw = readFileSync(paths.config, "utf-8");
  const parsed = JSON.parse(raw);
  const config = AppConfigSchema.parse(parsed);
  cachedConfig = config;
  return config;
}

export function saveConfig(config: AppConfig): void {
  ensureDirectories();
  const validated = AppConfigSchema.parse(config);
  writeFileSync(paths.config, JSON.stringify(validated, null, 2), "utf-8");
  cachedConfig = validated;
}

export function getConfig(): AppConfig {
  if (!cachedConfig) {
    return loadConfig();
  }
  return cachedConfig;
}

export function updateAgent(agentId: string, updates: Partial<AgentConfig>): AgentConfig | null {
  const config = loadConfig();
  const index = config.agents.findIndex((a) => a.id === agentId);
  if (index === -1) return null;

  const updated = { ...config.agents[index], ...updates };
  config.agents[index] = updated;
  saveConfig(config);
  return updated;
}

export function addAgent(agent: AgentConfig): void {
  const config = loadConfig();
  config.agents.push(agent);
  saveConfig(config);
}

export function removeAgent(agentId: string): boolean {
  const config = loadConfig();
  const before = config.agents.length;
  config.agents = config.agents.filter((a) => a.id !== agentId);
  if (config.agents.length === before) return false;
  saveConfig(config);
  return true;
}
