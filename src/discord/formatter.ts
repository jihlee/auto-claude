const DISCORD_MAX_LENGTH = 2000;

/**
 * Split text into chunks that fit within Discord's 2000-character message limit.
 * Preserves code blocks across chunk boundaries.
 */
export function formatResponse(text: string): string[] {
  if (text.length <= DISCORD_MAX_LENGTH) {
    return [text];
  }

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > 0) {
    if (remaining.length <= DISCORD_MAX_LENGTH) {
      chunks.push(remaining);
      break;
    }

    let splitAt = DISCORD_MAX_LENGTH;

    // Try to split at a newline before the limit
    const newlineIdx = remaining.lastIndexOf("\n", DISCORD_MAX_LENGTH);
    if (newlineIdx > DISCORD_MAX_LENGTH * 0.5) {
      splitAt = newlineIdx + 1;
    }

    let chunk = remaining.slice(0, splitAt);
    remaining = remaining.slice(splitAt);

    // Handle code blocks: if we're splitting inside an open code block,
    // close it in the current chunk and re-open in the next
    const openFences = (chunk.match(/```/g) || []).length;
    if (openFences % 2 !== 0) {
      // Odd number of fences = unclosed code block
      chunk += "\n```";
      remaining = "```\n" + remaining;
    }

    chunks.push(chunk);
  }

  return chunks;
}

/**
 * Remove bot mention from message content for a clean prompt.
 */
export function stripMention(content: string, botId: string): string {
  return content.replace(new RegExp(`<@!?${botId}>`, "g"), "").trim();
}
