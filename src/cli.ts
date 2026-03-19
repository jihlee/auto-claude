import { Command } from "commander";
import chalk from "chalk";
import { loadConfig } from "./config/store.js";
import { ensureDirectories } from "./config/paths.js";
import { AgentManager } from "./agents/manager.js";
import { HeartbeatRunner } from "./heartbeat/runner.js";
import { GatewayServer } from "./gateway/server.js";
import { refreshAgentRegistry } from "./agents/discovery.js";
import { syncClaudeAgents } from "./agents/claude-discovery.js";
import { ProjectManager } from "./projects/manager.js";
import { detectProject, scanDirectory, discoverClaudeProjects } from "./projects/discovery.js";
import { RemoteSessionManager } from "./remote-sessions/manager.js";
import { syslog } from "./gateway/system-log.js";

const program = new Command();

program
  .name("claude-pulse")
  .description("Heart beating multi-agent management tool for Claude Code CLI")
  .version("0.3.0");

// ── Gateway Command ──

program
  .command("start")
  .alias("gateway")
  .description("Start the gateway server with heartbeat runner")
  .option("-p, --port <port>", "Server port", "18888")
  .option("-h, --host <host>", "Server host", "0.0.0.0")
  .action(async (opts) => {
    ensureDirectories();
    const config = loadConfig();

    config.gateway.port = parseInt(opts.port) || config.gateway.port;
    config.gateway.host = opts.host || config.gateway.host;

    console.log(chalk.bold.cyan("\n  Claude Pulse v0.3.0\n"));
    console.log(chalk.dim("  Project-centric agent orchestration for Claude Code CLI\n"));

    // Check claude CLI is available
    try {
      const { execSync } = await import("node:child_process");
      execSync("claude --version", { stdio: "pipe" });
      console.log(chalk.green("  ✓ claude CLI found"));
    } catch {
      console.error(chalk.red("  ✗ claude CLI not found in PATH"));
      console.error(chalk.dim("    Install it: https://docs.anthropic.com/en/docs/claude-code"));
      process.exit(1);
    }

    syslog.info("startup", "Claude Pulse v0.3.0 starting");

    // Initialize agent manager
    const mgr = AgentManager.getInstance();
    mgr.initialize();
    syslog.info("startup", `Loaded ${mgr.getAllAgents().length} agents`);
    console.log(chalk.green(`  ✓ Loaded ${mgr.getAllAgents().length} agents`));

    // Discover Claude Code agents from ~/.claude/agents
    const discovery = syncClaudeAgents();
    if (discovery.created > 0 || discovery.updated > 0) {
      syslog.info("startup", `Discovered ${discovery.discovered.length} Claude agents`, `created: ${discovery.created}, updated: ${discovery.updated}`);
      console.log(chalk.green(`  ✓ Discovered ${discovery.discovered.length} Claude agents (${discovery.created} new, ${discovery.updated} updated)`));
    }

    // Initialize project manager
    const projectMgr = ProjectManager.getInstance();
    projectMgr.initialize();
    syslog.info("startup", `Loaded ${projectMgr.getAllProjects().length} projects`);
    console.log(chalk.green(`  ✓ Loaded ${projectMgr.getAllProjects().length} projects`));

    // Initialize remote session manager
    const sessionMgr = RemoteSessionManager.getInstance();
    sessionMgr.initialize();
    syslog.info("startup", "Remote session manager started");
    console.log(chalk.green(`  ✓ Remote session manager started (watchdog: 5s)`));

    // Refresh agent discovery registry
    refreshAgentRegistry();
    syslog.info("startup", "Agent registry refreshed");
    console.log(chalk.green("  ✓ Agent registry refreshed"));

    // Start gateway
    const gateway = new GatewayServer(config.gateway);
    gateway.setAppConfig(config);
    await gateway.start();
    console.log(chalk.green(`  ✓ Gateway at http://${config.gateway.host}:${config.gateway.port}`));

    // Start Discord bot if configured
    await gateway.startDiscord();
    if (config.discord?.enabled) {
      console.log(chalk.green("  ✓ Discord bot connected"));
    }

    // Start heartbeat runner
    const hb = HeartbeatRunner.getInstance();
    hb.start();
    syslog.info("startup", "Heartbeat runner started");
    console.log(chalk.green("  ✓ Heartbeat runner started"));
    console.log(chalk.green("  ✓ Linear webhook at POST /api/webhooks/linear"));
    syslog.info("startup", "System ready");
    console.log(chalk.green("  ✓ System ready\n"));

    // Handle shutdown
    const shutdown = async () => {
      console.log(chalk.yellow("\n  Shutting down..."));
      RemoteSessionManager.getInstance().stop();
      await gateway.stop();
      process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });

// ── Agent Commands ──

const agent = program.command("agent").description("Manage agents");

agent
  .command("add")
  .description("Add a new agent")
  .requiredOption("-n, --name <name>", "Agent name")
  .option("-m, --model <model>", "Model to use", "sonnet")
  .option("-r, --role <role>", "Agent role (coordinator|executor|researcher|reviewer|writer|monitor|custom)", "custom")
  .option("--interval <minutes>", "Heartbeat interval in minutes", "30")
  .option("--no-heartbeat", "Disable heartbeat")
  .option("--project <projectId>", "Link to a project")
  .action((opts) => {
    ensureDirectories();
    const mgr = AgentManager.getInstance();
    mgr.initialize();
    const state = mgr.createAgent({
      name: opts.name,
      model: opts.model,
      role: opts.role,
      projectId: opts.project,
      heartbeat: {
        enabled: opts.heartbeat !== false,
        intervalMinutes: parseInt(opts.interval) || 30,
      },
    });
    console.log(chalk.green(`✓ Agent created: ${state.config.name} (${state.config.id})`));
    console.log(chalk.dim(`  Model: ${state.config.model} | Role: ${state.config.role}`));
    console.log(chalk.dim(`  Heartbeat: ${state.config.heartbeat.enabled ? `every ${state.config.heartbeat.intervalMinutes}m` : "disabled"}`));

    refreshAgentRegistry();
  });

agent
  .command("list")
  .alias("ls")
  .description("List all agents")
  .action(() => {
    ensureDirectories();
    const mgr = AgentManager.getInstance();
    mgr.initialize();
    const agents = mgr.getAllAgents();
    if (agents.length === 0) {
      console.log(chalk.dim("No agents configured. Use: claude-pulse agent add --name <name>"));
      return;
    }
    console.log(chalk.bold(`\n  Agents (${agents.length}):\n`));
    for (const a of agents) {
      const status = a.status === "idle" ? chalk.green("●") : a.status === "running" ? chalk.yellow("●") : chalk.red("●");
      const source = a.config.source === "claude" ? chalk.blue("[claude]") : "";
      console.log(`  ${status} ${chalk.bold(a.config.name)} ${source} ${chalk.dim(`(${a.config.id})`)}`);
      console.log(chalk.dim(`    Model: ${a.config.model} | Role: ${a.config.role ?? "custom"} | Project: ${a.config.projectId ?? "-"}`));
      console.log(chalk.dim(`    Heartbeat: ${a.config.heartbeat.enabled ? `${a.config.heartbeat.intervalMinutes}m` : "off"} | Runs: ${a.runCount}`));
    }
    console.log();
  });

agent
  .command("remove <id>")
  .description("Remove an agent")
  .action((id) => {
    ensureDirectories();
    const mgr = AgentManager.getInstance();
    mgr.initialize();
    if (mgr.removeAgentById(id)) {
      console.log(chalk.green(`✓ Agent ${id} removed`));
      refreshAgentRegistry();
    } else {
      console.log(chalk.red(`✗ Agent ${id} not found`));
    }
  });

agent
  .command("run <id>")
  .description("Run a prompt on an agent")
  .requiredOption("-p, --prompt <prompt>", "Prompt to send")
  .action(async (id, opts) => {
    ensureDirectories();
    const mgr = AgentManager.getInstance();
    mgr.initialize();

    mgr.on("agent-event", (event) => {
      if (event.type === "agent:run:output" && event.agentId === id) {
        const data = event.data as { chunk: string };
        process.stdout.write(data.chunk);
      }
    });

    console.log(chalk.dim(`Running prompt on agent ${id}...\n`));
    const log = await mgr.runTask(id, opts.prompt);
    if (log) {
      console.log(chalk.green(`\n✓ Complete (exit ${log.exitCode})`));
      if (log.error) console.log(chalk.red(`  Error: ${log.error}`));
    } else {
      console.log(chalk.red("✗ Agent not found or busy"));
    }
  });

agent
  .command("discover")
  .description("Discover Claude Code agents from ~/.claude/agents")
  .action(() => {
    ensureDirectories();
    const mgr = AgentManager.getInstance();
    mgr.initialize();
    const result = syncClaudeAgents();
    console.log(chalk.bold(`\n  Claude Agent Discovery\n`));
    console.log(`  Found: ${result.discovered.length} agent definitions`);
    console.log(`  Created: ${result.created}`);
    console.log(`  Updated: ${result.updated}`);
    if (result.discovered.length > 0) {
      console.log();
      for (const d of result.discovered) {
        console.log(`  ${chalk.cyan(d.name)} ${chalk.dim(`(${d.model})`)} - ${d.filename}`);
      }
    }
    console.log();
  });

// ── Project Commands ──

const project = program.command("project").description("Manage projects");

project
  .command("create")
  .description("Create a new project")
  .requiredOption("-n, --name <name>", "Project name")
  .option("-d, --description <desc>", "Project description")
  .option("-g, --github <repo>", "GitHub repo (e.g., owner/repo)")
  .option("-l, --local-path <path>", "Local project path")
  .action((opts) => {
    ensureDirectories();
    ProjectManager.getInstance().initialize();
    const p = ProjectManager.getInstance().createProject({
      name: opts.name,
      description: opts.description,
      githubRepo: opts.github,
      localPath: opts.localPath,
    });
    console.log(chalk.green(`✓ Project created: ${p.name} (${p.id})`));
    if (p.githubRepo) console.log(chalk.dim(`  GitHub: ${p.githubRepo}`));
  });

project
  .command("list")
  .alias("ls")
  .description("List all projects")
  .action(() => {
    ensureDirectories();
    ProjectManager.getInstance().initialize();
    const projects = ProjectManager.getInstance().getAllProjects();
    if (projects.length === 0) {
      console.log(chalk.dim("No projects. Use: claude-pulse project create --name <name>"));
      return;
    }
    console.log(chalk.bold(`\n  Projects (${projects.length}):\n`));
    for (const p of projects) {
      console.log(`  ${chalk.bold(p.name)} ${chalk.dim(`(${p.id})`)}`);
      if (p.githubRepo) console.log(chalk.dim(`    GitHub: ${p.githubRepo}`));
      console.log(chalk.dim(`    Agents: ${p.agentIds.length} | Linear: ${p.linear.enabled ? "enabled" : "disabled"}`));
    }
    console.log();
  });

project
  .command("link-agent")
  .description("Link an agent to a project")
  .requiredOption("-p, --project <projectId>", "Project ID")
  .requiredOption("-a, --agent <agentId>", "Agent ID")
  .action((opts) => {
    ensureDirectories();
    AgentManager.getInstance().initialize();
    ProjectManager.getInstance().initialize();
    const ok = ProjectManager.getInstance().linkAgent(opts.project, opts.agent);
    if (ok) {
      console.log(chalk.green(`✓ Agent ${opts.agent} linked to project ${opts.project}`));
    } else {
      console.log(chalk.red(`✗ Failed to link agent`));
    }
  });

project
  .command("register")
  .description("Register current directory as a project (auto-detects name, git remote, etc.)")
  .option("-n, --name <name>", "Override project name")
  .option("-d, --dir <dir>", "Directory to register (defaults to cwd)")
  .action((opts) => {
    ensureDirectories();
    ProjectManager.getInstance().initialize();
    AgentManager.getInstance().initialize();

    const dir = opts.dir || process.cwd();
    const detected = detectProject(dir);

    // Allow name override
    if (opts.name) detected.name = opts.name;

    // Check for duplicate localPath
    const existing = ProjectManager.getInstance().getAllProjects();
    const dup = existing.find((p) => p.localPath === detected.localPath);
    if (dup) {
      console.log(chalk.yellow(`⚠ Project already registered: ${dup.name} (${dup.id})`));
      console.log(chalk.dim(`  Path: ${dup.localPath}`));
      return;
    }

    const p = ProjectManager.getInstance().createProject({
      name: detected.name,
      description: detected.description,
      githubRepo: detected.githubRepo,
      localPath: detected.localPath,
    });

    console.log(chalk.green(`✓ Project registered: ${p.name} (${p.id})`));
    console.log(chalk.dim(`  Path: ${detected.localPath}`));
    if (detected.githubRepo) console.log(chalk.dim(`  GitHub: ${detected.githubRepo}`));
    if (detected.description) console.log(chalk.dim(`  Description: ${detected.description}`));
  });

project
  .command("scan <dir>")
  .description("Scan a directory for git repos and register them as projects")
  .action((dir) => {
    ensureDirectories();
    ProjectManager.getInstance().initialize();
    AgentManager.getInstance().initialize();

    console.log(chalk.dim(`\n  Scanning ${dir}...\n`));
    const discovered = scanDirectory(dir);

    if (discovered.length === 0) {
      console.log(chalk.dim("  No git repositories found."));
      return;
    }

    const existing = ProjectManager.getInstance().getAllProjects();
    const existingPaths = new Set(existing.map((p) => p.localPath));

    let created = 0;
    let skipped = 0;

    for (const d of discovered) {
      if (existingPaths.has(d.localPath)) {
        console.log(chalk.dim(`  ⊘ ${d.name} (already registered)`));
        skipped++;
        continue;
      }

      const p = ProjectManager.getInstance().createProject({
        name: d.name,
        description: d.description,
        githubRepo: d.githubRepo,
        localPath: d.localPath,
      });
      console.log(chalk.green(`  ✓ ${p.name}`) + chalk.dim(` → ${d.localPath}`));
      created++;
    }

    console.log(chalk.bold(`\n  Found: ${discovered.length} | Created: ${created} | Skipped: ${skipped}\n`));
  });

project
  .command("scan-claude")
  .description("Discover and register projects from ~/.claude/projects")
  .action(() => {
    ensureDirectories();
    ProjectManager.getInstance().initialize();
    AgentManager.getInstance().initialize();

    console.log(chalk.dim("\n  Scanning ~/.claude/projects...\n"));
    const discovered = discoverClaudeProjects();

    if (discovered.length === 0) {
      console.log(chalk.dim("  No projects found in ~/.claude/projects."));
      return;
    }

    const existing = ProjectManager.getInstance().getAllProjects();
    const existingPaths = new Set(existing.map((p) => p.localPath));

    let created = 0;
    let skipped = 0;

    for (const d of discovered) {
      if (existingPaths.has(d.localPath)) {
        console.log(chalk.dim(`  ⊘ ${d.name} (already registered)`));
        skipped++;
        continue;
      }

      const p = ProjectManager.getInstance().createProject({
        name: d.name,
        description: d.description,
        githubRepo: d.githubRepo,
        localPath: d.localPath,
      });
      console.log(chalk.green(`  ✓ ${p.name}`) + chalk.dim(` → ${d.localPath}`));
      created++;
    }

    console.log(chalk.bold(`\n  Found: ${discovered.length} | Created: ${created} | Skipped: ${skipped}\n`));
  });

// ── Status Command ──

program
  .command("status")
  .description("Show system status")
  .action(() => {
    ensureDirectories();
    const config = loadConfig();
    const mgr = AgentManager.getInstance();
    mgr.initialize();
    ProjectManager.getInstance().initialize();
    const agents = mgr.getAllAgents();
    const projects = ProjectManager.getInstance().getAllProjects();

    console.log(chalk.bold.cyan("\n  Claude Pulse Status\n"));
    console.log(`  Gateway: ${chalk.dim(`${config.gateway.host}:${config.gateway.port}`)}`);
    console.log(`  Agents:  ${agents.length}`);
    console.log(`  Projects: ${projects.length}`);
    console.log();

    if (projects.length > 0) {
      console.log(chalk.bold("  Projects:\n"));
      for (const p of projects) {
        console.log(`  ${chalk.bold(p.name)} ${chalk.dim(`(${p.id})`)}`);
        if (p.githubRepo) console.log(chalk.dim(`    GitHub: ${p.githubRepo}`));
        console.log(chalk.dim(`    Agents: ${p.agentIds.length} | Linear: ${p.linear.enabled ? "enabled" : "disabled"}`));
      }
      console.log();
    }

    for (const a of agents) {
      const hb = a.config.heartbeat;
      const roleTag = a.config.role !== "custom" ? chalk.cyan(`[${a.config.role}]`) : "";
      const sourceTag = a.config.source === "claude" ? chalk.blue("[claude]") : "";
      console.log(`  ${chalk.bold(a.config.name)} ${roleTag} ${sourceTag} ${chalk.dim(`(${a.config.id})`)}`);
      console.log(`    Status: ${a.status} | Model: ${a.config.model} | Project: ${a.config.projectId ?? "-"}`);
      console.log(`    Heartbeat: ${hb.enabled ? `${hb.intervalMinutes}m` : "off"} | Runs: ${a.runCount} | Heartbeats: ${a.heartbeatCount}`);
      if (a.lastError) console.log(chalk.red(`    Last error: ${a.lastError}`));
    }

    console.log();
  });

program.parse();
