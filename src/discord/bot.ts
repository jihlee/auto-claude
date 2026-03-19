import { EventEmitter } from "node:events";
import {
  Client,
  GatewayIntentBits,
  Partials,
  type Message,
} from "discord.js";
import type { DiscordConfig } from "../config/schema.js";
import { AgentManager } from "../agents/manager.js";
import { MessageRouter } from "./router.js";
import { getSessionKey } from "./session.js";
import { formatResponse, stripMention } from "./formatter.js";
import type { DiscordBotEvent } from "./types.js";
import { syslog } from "../gateway/system-log.js";

export class DiscordBot extends EventEmitter {
  private client: Client;
  private router: MessageRouter;
  private config: DiscordConfig;

  constructor(config: DiscordConfig) {
    super();
    this.config = config;
    this.router = new MessageRouter(config);

    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.DirectMessages,
      ],
      partials: [Partials.Channel], // Required for DM support
    });
  }

  async start(): Promise<void> {
    const token = this.config.botToken ?? process.env.DISCORD_BOT_TOKEN;
    if (!token) {
      throw new Error("Discord bot token not configured. Set discord.botToken in config or DISCORD_BOT_TOKEN env var.");
    }

    this.client.on("ready", () => {
      syslog.info("discord", `Bot connected as ${this.client.user?.tag}`);
      this.emitEvent("discord:connected", {
        tag: this.client.user?.tag,
        guilds: this.client.guilds.cache.size,
      });
    });

    this.client.on("messageCreate", (message) => {
      this.handleMessage(message).catch((err) => {
        const errMsg = err instanceof Error ? err.message : String(err);
        syslog.error("discord", "Message handler error", errMsg);
        this.emitEvent("discord:error", { error: errMsg });
      });
    });

    this.client.on("error", (err) => {
      syslog.error("discord", "Client error", err.message);
      this.emitEvent("discord:error", { error: err.message });
    });

    await this.client.login(token);
  }

  async stop(): Promise<void> {
    this.client.destroy();
    syslog.info("discord", "Bot disconnected");
    this.emitEvent("discord:disconnected", {});
  }

  getStatus(): { connected: boolean; tag?: string; guilds: number; channelBindings: number } {
    return {
      connected: this.client.isReady(),
      tag: this.client.user?.tag,
      guilds: this.client.guilds.cache.size,
      channelBindings: this.config.channelBindings.length,
    };
  }

  updateConfig(config: DiscordConfig): void {
    this.config = config;
    this.router = new MessageRouter(config);
  }

  private async handleMessage(message: Message): Promise<void> {
    // Ignore bot messages
    if (message.author.bot) return;

    // Check allowlists
    if (!this.router.isAllowed(message)) return;

    // Check mention requirement
    const botUserId = this.client.user?.id;
    if (!botUserId) return;
    if (!this.router.shouldProcess(message, botUserId)) return;

    // Resolve agent
    const agentId = this.router.resolveAgent(message);
    if (!agentId) {
      // No agent configured — silently ignore in guild, reply in DM
      if (message.channel.isDMBased()) {
        await message.reply("No agent configured. Set a default agent in Discord config.");
      }
      return;
    }

    const agentMgr = AgentManager.getInstance();
    const agent = agentMgr.getAgent(agentId);
    if (!agent) {
      await message.reply(`Agent \`${agentId}\` not found.`);
      return;
    }

    // Check if agent is busy
    if (agent.status === "running" || agent.status === "heartbeat") {
      await message.reply("Agent is currently busy. Please wait for the current task to finish.");
      return;
    }

    // Build prompt
    const prompt = stripMention(message.content, botUserId);
    if (!prompt) return; // Empty after stripping mention

    const sessionId = getSessionKey(message);

    this.emitEvent("discord:message:received", {
      userId: message.author.id,
      username: message.author.username,
      channelId: message.channel.id,
      agentId,
      promptLength: prompt.length,
    });

    // Show typing indicator
    const channel = message.channel;
    const sendTyping = () => {
      if ("sendTyping" in channel && typeof channel.sendTyping === "function") {
        (channel.sendTyping as () => Promise<void>)().catch((e) => {
          syslog.debug("discord", "sendTyping failed", e instanceof Error ? e.message : String(e));
        });
      }
    };
    const typingInterval = setInterval(sendTyping, 8_000);
    sendTyping();

    try {
      const log = await agentMgr.runTask(agentId, prompt, {
        sessionId,
        persistSession: true,
      });

      clearInterval(typingInterval);

      if (!log || !log.response) {
        await message.reply("Agent returned no response.");
        return;
      }

      // Send chunked response
      const chunks = formatResponse(log.response);
      for (const chunk of chunks) {
        await message.reply(chunk);
      }

      this.emitEvent("discord:message:sent", {
        agentId,
        channelId: message.channel.id,
        responseLength: log.response.length,
        chunks: chunks.length,
      });
    } catch (err) {
      clearInterval(typingInterval);
      const errMsg = err instanceof Error ? err.message : String(err);
      syslog.error("discord", `Agent run failed: ${agentId}`, errMsg);
      await message.reply(`Error: ${errMsg}`).catch((replyErr) => {
        syslog.error("discord", "Failed to send error reply", replyErr instanceof Error ? replyErr.message : String(replyErr));
      });
      this.emitEvent("discord:error", { agentId, error: errMsg });
    }
  }

  private emitEvent(type: DiscordBotEvent["type"], data: Record<string, unknown>): void {
    const event: DiscordBotEvent = { type, timestamp: Date.now(), data };
    this.emit("discord-event", event);
  }
}
