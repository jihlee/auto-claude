import type { Message } from "discord.js";
import type { DiscordConfig } from "../config/schema.js";

export class MessageRouter {
  constructor(private config: DiscordConfig) {}

  /**
   * Resolve which agent should handle this message.
   * Priority: thread parent binding → channel binding → default agent → null
   */
  resolveAgent(message: Message): string | null {
    // Thread: use parent channel's binding
    const channel = message.channel;
    if (channel.isThread() && channel.parentId) {
      const parentBinding = this.config.channelBindings.find(
        (b) => b.channelId === channel.parentId
      );
      if (parentBinding) return parentBinding.agentId;
    }

    // Channel binding
    const binding = this.config.channelBindings.find(
      (b) => b.channelId === message.channel.id
    );
    if (binding) return binding.agentId;

    // DM: use default agent
    if (message.channel.isDMBased()) {
      return this.config.defaultAgentId ?? null;
    }

    // Guild channel with no binding: no handler
    return null;
  }

  /**
   * Check if the message sender and guild are allowed.
   */
  isAllowed(message: Message): boolean {
    // Check user allowlist (empty = allow all)
    if (this.config.allowedUserIds.length > 0) {
      if (!this.config.allowedUserIds.includes(message.author.id)) {
        return false;
      }
    }

    // Check guild allowlist (empty = allow all)
    if (message.guild && this.config.allowedGuildIds.length > 0) {
      if (!this.config.allowedGuildIds.includes(message.guild.id)) {
        return false;
      }
    }

    return true;
  }

  /**
   * Check if the bot should process this message based on mention requirements.
   */
  shouldProcess(message: Message, botUserId: string): boolean {
    // DMs: always process
    if (message.channel.isDMBased()) {
      return true;
    }

    // Guild: check mention requirement
    if (this.config.requireMention) {
      return message.mentions.users.has(botUserId);
    }

    return true;
  }
}
