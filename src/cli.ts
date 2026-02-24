import { Command } from "commander";
import chalk from "chalk";
import { loadConfig } from "./config/store.js";
import { ensureDirectories } from "./config/paths.js";
import { AgentManager } from "./agents/manager.js";
import { HeartbeatRunner } from "./heartbeat/runner.js";
import { GatewayServer } from "./gateway/server.js";
import { refreshAgentRegistry } from "./agents/discovery.js";
import { TeamManager } from "./orchestration/team.js";
import { runCoordinatedTask } from "./orchestration/coordinator.js";

const program = new Command();

program
  .name("claude-pulse")
  .description("Heart beating multi-agent management tool for Claude Code CLI")
  .version("0.2.0");

// ── Gateway Command ──

program
  .command("start")
  .alias("gateway")
  .description("Start the gateway server with heartbeat runner")
  .option("-p, --port <port>", "Server port", "18888")
  .option("-h, --host <host>", "Server host", "127.0.0.1")
  .action(async (opts) => {
    ensureDirectories();
    const config = loadConfig();

    config.gateway.port = parseInt(opts.port) || config.gateway.port;
    config.gateway.host = opts.host || config.gateway.host;

    console.log(chalk.bold.cyan("\n  Claude Pulse v0.2.0\n"));
    console.log(chalk.dim("  Multi-agent heartbeat management for Claude Code CLI\n"));

    // Initialize agent manager
    const mgr = AgentManager.getInstance();
    mgr.initialize();
    console.log(chalk.green(`  ✓ Loaded ${mgr.getAllAgents().length} agents`));

    // Refresh agent discovery registry
    refreshAgentRegistry();
    console.log(chalk.green("  ✓ Agent registry refreshed"));

    // Start gateway
    const gateway = new GatewayServer(config.gateway);
    await gateway.start();
    console.log(chalk.green(`  ✓ Gateway at http://${config.gateway.host}:${config.gateway.port}`));

    // Start heartbeat runner
    const hb = HeartbeatRunner.getInstance();
    hb.start();
    console.log(chalk.green("  ✓ Heartbeat runner started"));
    console.log(chalk.green("  ✓ Multi-agent system ready\n"));

    // Handle shutdown
    const shutdown = async () => {
      console.log(chalk.yellow("\n  Shutting down..."));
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
  .action((opts) => {
    ensureDirectories();
    const mgr = AgentManager.getInstance();
    mgr.initialize();
    const state = mgr.createAgent({
      name: opts.name,
      model: opts.model,
      role: opts.role,
      heartbeat: {
        enabled: opts.heartbeat !== false,
        intervalMinutes: parseInt(opts.interval) || 30,
      },
    });
    console.log(chalk.green(`✓ Agent created: ${state.config.name} (${state.config.id})`));
    console.log(chalk.dim(`  Model: ${state.config.model} | Role: ${state.config.role}`));
    console.log(chalk.dim(`  Heartbeat: ${state.config.heartbeat.enabled ? `every ${state.config.heartbeat.intervalMinutes}m` : "disabled"}`));

    // Refresh registry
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
      console.log(`  ${status} ${chalk.bold(a.config.name)} ${chalk.dim(`(${a.config.id})`)}`);
      console.log(chalk.dim(`    Model: ${a.config.model} | Role: ${a.config.role ?? "custom"} | Team: ${a.config.team ?? "-"}`));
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

// ── Team Commands ──

const team = program.command("team").description("Manage agent teams");

team
  .command("create")
  .description("Create a new team")
  .requiredOption("-n, --name <name>", "Team name")
  .option("-d, --description <desc>", "Team description")
  .action((opts) => {
    ensureDirectories();
    const t = TeamManager.getInstance().createTeam(opts.name, opts.description);
    console.log(chalk.green(`✓ Team created: ${t.name} (${t.id})`));
  });

team
  .command("list")
  .alias("ls")
  .description("List all teams")
  .action(() => {
    const teams = TeamManager.getInstance().getAllTeams();
    if (teams.length === 0) {
      console.log(chalk.dim("No teams. Use: claude-pulse team create --name <name>"));
      return;
    }
    console.log(chalk.bold(`\n  Teams (${teams.length}):\n`));
    for (const t of teams) {
      console.log(`  ${chalk.bold(t.name)} ${chalk.dim(`(${t.id})`)}`);
      console.log(chalk.dim(`    Members: ${t.memberIds.length} | Coordinator: ${t.coordinatorId ?? "none"} | Status: ${t.status}`));
    }
    console.log();
  });

team
  .command("add-member")
  .description("Add an agent to a team")
  .requiredOption("-t, --team <teamId>", "Team ID")
  .requiredOption("-a, --agent <agentId>", "Agent ID")
  .option("-c, --coordinator", "Set as coordinator")
  .action((opts) => {
    ensureDirectories();
    AgentManager.getInstance().initialize();
    const mgr = TeamManager.getInstance();
    mgr.addMember(opts.team, opts.agent);
    if (opts.coordinator) {
      mgr.setCoordinator(opts.team, opts.agent);
    }
    console.log(chalk.green(`✓ Agent ${opts.agent} added to team ${opts.team}${opts.coordinator ? " as coordinator" : ""}`));
  });

team
  .command("run")
  .description("Run a coordinated task on a team")
  .requiredOption("-t, --team <teamId>", "Team ID")
  .requiredOption("-p, --prompt <task>", "Task to execute")
  .action(async (opts) => {
    ensureDirectories();
    AgentManager.getInstance().initialize();
    console.log(chalk.dim(`Running coordinated task on team ${opts.team}...\n`));
    try {
      const result = await runCoordinatedTask(opts.team, opts.prompt);
      console.log(chalk.green(`\n✓ Complete (${result.rounds} rounds, ${result.delegations} delegations)`));
      console.log(chalk.dim("\nResponse:"));
      console.log(result.response);
    } catch (err) {
      console.log(chalk.red(`✗ ${err instanceof Error ? err.message : String(err)}`));
    }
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
    const agents = mgr.getAllAgents();
    const teams = TeamManager.getInstance().getAllTeams();

    console.log(chalk.bold.cyan("\n  Claude Pulse Status\n"));
    console.log(`  Gateway: ${chalk.dim(`${config.gateway.host}:${config.gateway.port}`)}`);
    console.log(`  Agents:  ${agents.length}`);
    console.log(`  Teams:   ${teams.length}`);
    console.log();

    for (const a of agents) {
      const hb = a.config.heartbeat;
      const roleTag = a.config.role !== "custom" ? chalk.cyan(`[${a.config.role}]`) : "";
      console.log(`  ${chalk.bold(a.config.name)} ${roleTag} ${chalk.dim(`(${a.config.id})`)}`);
      console.log(`    Status: ${a.status} | Model: ${a.config.model} | Team: ${a.config.team ?? "-"}`);
      console.log(`    Heartbeat: ${hb.enabled ? `${hb.intervalMinutes}m` : "off"} | Runs: ${a.runCount} | Heartbeats: ${a.heartbeatCount}`);
      if (a.lastError) console.log(chalk.red(`    Last error: ${a.lastError}`));
    }

    if (teams.length > 0) {
      console.log(chalk.bold("\n  Teams:\n"));
      for (const t of teams) {
        console.log(`  ${chalk.bold(t.name)} ${chalk.dim(`(${t.id})`)} - ${t.memberIds.length} members`);
      }
    }
    console.log();
  });

program.parse();
