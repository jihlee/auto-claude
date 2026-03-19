import type { Message } from "discord.js";

/**
 * Generate a deterministic session key for a Discord message context.
 * Uses hyphens (not colons) for filesystem safety in Claude CLI session storage.
 */
export function getSessionKey(message: Message): string {
  // Threads get their own isolated session
  if (message.channel.isThread()) {
    return `discord-thread-${message.channel.id}`;
  }

  // DMs use the author's user ID
  if (message.channel.isDMBased()) {
    return `discord-dm-${message.author.id}`;
  }

  // Guild channels use the channel ID
  return `discord-channel-${message.channel.id}`;
}
