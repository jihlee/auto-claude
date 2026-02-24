import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, basename } from "node:path";
import { homedir } from "node:os";
import { AgentManager } from "./manager.js";
import { loadConfig } from "../config/store.js";

const DEFAULT_CLAUDE_AGENTS_PATH = join(homedir(), ".claude", "agents");

/**
 * Parsed frontmatter from a Claude Code agent .md file.
 */
interface ClaudeAgentDef {
  filename: string;
  name: string;
  description: string;
  model: string;
  color?: string;
  memory?: string;
  body: string;
}

/**
 * Parse YAML-ish frontmatter from an agent .md file.
 * Format:
 * ---
 * name: my-agent
 * description: "..."
 * model: opus
 * ---
 * (body)
 */
function parseFrontmatter(content: string, filename: string): ClaudeAgentDef {
  const def: ClaudeAgentDef = {
    filename,
    name: basename(filename, ".md"),
    description: "",
    model: "sonnet",
    body: content,
  };

  const fmMatch = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);
  if (!fmMatch) return def;

  const frontmatter = fmMatch[1];
  def.body = fmMatch[2].trim();

  for (const line of frontmatter.split("\n")) {
    const kv = line.match(/^(\w+):\s*(.+)$/);
    if (!kv) continue;
    const [, key, rawValue] = kv;
    // Strip quotes
    const value = rawValue.replace(/^["']|["']$/g, "").trim();
    switch (key) {
      case "name":
        def.name = value;
        break;
      case "description":
        def.description = value;
        break;
      case "model":
        def.model = value;
        break;
      case "color":
        def.color = value;
        break;
      case "memory":
        def.memory = value;
        break;
    }
  }

  return def;
}

/**
 * Discover Claude Code agent definitions from ~/.claude/agents directory.
 * Returns list of agent definitions parsed from .md files.
 */
export function discoverClaudeAgents(customPath?: string): ClaudeAgentDef[] {
  const config = loadConfig();
  const agentsPath = customPath ?? config.claudeAgentsPath ?? DEFAULT_CLAUDE_AGENTS_PATH;

  if (!existsSync(agentsPath)) return [];

  const files = readdirSync(agentsPath).filter((f) => f.endsWith(".md"));
  const agents: ClaudeAgentDef[] = [];

  for (const file of files) {
    try {
      const content = readFileSync(join(agentsPath, file), "utf-8");
      agents.push(parseFrontmatter(content, file));
    } catch {
      // Skip unreadable files
    }
  }

  return agents;
}

/**
 * Sync discovered Claude agents into the AgentManager.
 * Creates agents that don't exist yet, updates ones that do.
 * Returns the number of newly created agents.
 */
export function syncClaudeAgents(customPath?: string): {
  created: number;
  updated: number;
  discovered: ClaudeAgentDef[];
} {
  const discovered = discoverClaudeAgents(customPath);
  const mgr = AgentManager.getInstance();
  const existing = mgr.getAllAgents();

  let created = 0;
  let updated = 0;

  for (const def of discovered) {
    // Check if we already have an agent sourced from this file
    const existingAgent = existing.find(
      (a) => a.config.source === "claude" && a.config.sourceFile === def.filename
    );

    if (existingAgent) {
      // Update if model or name changed
      if (
        existingAgent.config.model !== def.model ||
        existingAgent.config.name !== def.name
      ) {
        mgr.updateAgentConfig(existingAgent.config.id, {
          name: def.name,
          model: def.model,
          systemPrompt: def.body,
        });
        updated++;
      }
    } else {
      // Create new agent from Claude definition
      mgr.createAgent({
        name: def.name,
        model: def.model,
        role: "custom",
        systemPrompt: def.body,
        source: "claude",
        sourceFile: def.filename,
        heartbeat: { enabled: false },
      } as any);
      created++;
    }
  }

  return { created, updated, discovered };
}
