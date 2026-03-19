# Discord Bot Integration for Claude Pulse

**Date:** 2026-03-19
**Approach:** Gateway-embedded Discord module (Approach 1)

## Overview

Add a Discord bot to Claude Pulse that enables bidirectional conversational interaction with agents through Discord. Users can send messages in DMs, guild channels, or threads, and the bot routes them to configured agents, returning responses in-channel.

Inspired by [OpenClaw's Discord extension](https://github.com/openclaw/openclaw/tree/main/extensions/discord) but tailored to Claude Pulse's simpler architecture.

## Requirements

- **Bidirectional conversation**: Discord message → agent processes → reply posted to Discord
- **DM support**: Direct messages routed to a default agent
- **Guild channel support**: Channels bound to specific agents, mention-gated
- **Thread support**: Threads create isolated conversation contexts
- **Channel = Session**: Messages in the same channel/thread share conversation context via Claude CLI `--session-id`
- **Channel→Agent binding**: Configure which agent handles which channel
- **Access control**: Allowlists for guilds and users
- **Streaming-aware**: Long responses chunked to Discord's 2000-char limit
- **Event forwarding**: Discord bot events forwarded to UI via existing WebSocket system

## Architecture

```
GatewayServer
├── HTTP/WebSocket (existing)
├── Linear Webhook (existing)
└── DiscordBot (new)
    ├── discord.js Client (WebSocket gateway to Discord)
    ├── MessageRouter
    │   ├── DM → defaultAgentId
    │   ├── Channel → channelBindings[channelId].agentId
    │   └── Thread → parent channel's agent (isolated session)
    ├── SessionManager
    │   ├── DM: session key = `discord:dm:{userId}`
    │   ├── Channel: session key = `discord:channel:{channelId}`
    │   └── Thread: session key = `discord:thread:{threadId}`
    └── ResponseFormatter
        ├── 2000-char chunking
        ├── Code block preservation
        └── Typing indicator lifecycle
```

### Lifecycle

1. Gateway `start()` calls `DiscordBot.start()` if `config.discord.enabled`
2. Discord bot connects via discord.js `Client` with `GatewayIntentBits.Guilds`, `MessageContent`, `GuildMessages`, `DirectMessages`
3. On `messageCreate`:
   - Filter: ignore bot messages, check allowlists, check mention requirement
   - Resolve agent via routing rules
   - Show typing indicator
   - Call `AgentManager.runTask(agentId, prompt)` with session context
   - Format and send response (chunked if needed)
4. Gateway `stop()` calls `DiscordBot.stop()` (graceful disconnect)

## Config Schema

```typescript
// Added to config/schema.ts

const DiscordChannelBindingSchema = z.object({
  channelId: z.string(),
  agentId: z.string(),
  channelName: z.string().optional(), // display only
});

const DiscordConfigSchema = z.object({
  enabled: z.boolean().default(false),
  botToken: z.string().optional(), // or env DISCORD_BOT_TOKEN
  defaultAgentId: z.string().optional(), // handles DMs
  channelBindings: z.array(DiscordChannelBindingSchema).default([]),
  requireMention: z.boolean().default(true), // guild channels only
  allowedGuildIds: z.array(z.string()).default([]), // empty = all
  allowedUserIds: z.array(z.string()).default([]), // empty = all
});

// AppConfigSchema gains:
discord: DiscordConfigSchema.default({})
```

Token resolution: `config.discord.botToken` ?? `process.env.DISCORD_BOT_TOKEN`

## File Structure

```
src/discord/
├── bot.ts            # DiscordBot class - lifecycle, client setup
├── router.ts         # Message routing: channel/DM/thread → agent
├── session.ts        # Session key generation and management
├── formatter.ts      # Response chunking, code block handling
└── types.ts          # Discord-specific type definitions
```

## Core Components

### 1. DiscordBot (`src/discord/bot.ts`)

```typescript
export class DiscordBot {
  private client: Client;
  private router: MessageRouter;
  private config: DiscordConfig;

  constructor(config: DiscordConfig) { ... }

  async start(): Promise<void>
  // - Create discord.js Client with required intents
  // - Register messageCreate handler
  // - Login with bot token
  // - Emit 'discord:connected' event

  async stop(): Promise<void>
  // - Destroy client
  // - Emit 'discord:disconnected' event

  private async handleMessage(message: Message): Promise<void>
  // - Guard: ignore bots, check allowlists
  // - Guard: in guild, check requireMention
  // - Resolve agent via router
  // - Build prompt from message content (strip bot mention)
  // - Show typing indicator
  // - Run agent task with session ID
  // - Send chunked response
  // - Handle errors gracefully (react with ❌, send error summary)
}
```

### 2. MessageRouter (`src/discord/router.ts`)

```typescript
export class MessageRouter {
  constructor(config: DiscordConfig) { ... }

  resolveAgent(message: Message): string | null
  // Priority:
  // 1. Thread → parent channel binding
  // 2. Channel → channelBindings match
  // 3. DM → defaultAgentId
  // 4. null (no handler)

  isAllowed(message: Message): boolean
  // Check guild allowlist and user allowlist

  shouldProcess(message: Message, botUserId: string): boolean
  // In guild: check requireMention
  // In DM: always true
}
```

### 3. SessionManager (`src/discord/session.ts`)

```typescript
export function getSessionKey(message: Message): string
// Thread:  `discord:thread:{threadId}`
// Channel: `discord:channel:{channelId}`
// DM:      `discord:dm:{userId}`
```

Session keys map to Claude CLI's `--session-id` flag. This keeps conversation context within each channel/thread. The `--no-session-persistence` flag is **removed** for Discord runs so sessions persist across messages.

### 4. ResponseFormatter (`src/discord/formatter.ts`)

```typescript
export function formatResponse(text: string): string[]
// - Split into ≤2000 char chunks
// - Preserve code blocks (``` ... ```) across chunks
// - Preserve markdown formatting

export function stripMention(content: string, botId: string): string
// Remove <@botId> from message content for clean prompt
```

## Session Persistence

Key difference from existing `runTask`: Discord conversations need persistent sessions.

The `CliRunOptions` already supports `sessionId`. For Discord, we:
1. Generate a deterministic session ID from the session key (e.g., `discord-channel-123456`)
2. Pass it via `--session-id` to Claude CLI
3. **Remove** `--no-session-persistence` flag for Discord-originated runs

This requires a small change to `cli-runner.ts`:

```typescript
export interface CliRunOptions {
  agent: AgentConfig;
  prompt: string;
  sessionId?: string;
  appendSystemPrompt?: string;
  persistSession?: boolean;  // NEW: default false, true for Discord
  onOutput?: (chunk: string) => void;
  onError?: (chunk: string) => void;
}
```

When `persistSession` is true, omit `--no-session-persistence` from args.

## Gateway Integration

### Server startup (`server.ts`)

```typescript
// In GatewayServer constructor or start():
import { DiscordBot } from "../discord/bot.js";

// After existing setup:
const appConfig = loadConfig();
if (appConfig.discord?.enabled) {
  this.discordBot = new DiscordBot(appConfig.discord);
  await this.discordBot.start();
  syslog.info("discord", "Discord bot connected");
}
```

### Event forwarding

DiscordBot emits events that get forwarded to UI clients:

```typescript
this.discordBot.on("discord-event", (event) => {
  this.broadcast(makeEvent("discord", event));
});
```

Events: `discord:connected`, `discord:disconnected`, `discord:message:received`, `discord:message:sent`, `discord:error`

### Shutdown

```typescript
// In GatewayServer.stop():
if (this.discordBot) {
  await this.discordBot.stop();
}
```

## WS RPC Methods (for UI management)

```
discord.status    → { connected, guilds, channelBindings }
discord.config    → get/update Discord config
discord.channels  → list available channels in connected guilds
discord.bind      → bind channel to agent
discord.unbind    → remove channel binding
discord.test      → send test message to channel
```

## Message Flow (detailed)

```
1. User sends "Fix the login bug" in #frontend channel
2. discord.js messageCreate fires
3. Guard checks:
   - Not a bot ✓
   - Guild in allowedGuildIds ✓ (or empty = allow all)
   - User in allowedUserIds ✓ (or empty = allow all)
   - Message mentions bot ✓ (requireMention: true)
4. Router: #frontend (channelId: 123) → agentId: "frontend-agent"
5. Strip mention: "Fix the login bug"
6. Session key: "discord:channel:123" → sessionId: "discord-channel-123"
7. channel.sendTyping()
8. AgentManager.runTask("frontend-agent", prompt, { sessionId, persistSession: true })
9. Agent runs Claude CLI with --session-id discord-channel-123
10. Response: "I found the issue in auth.ts line 42..."
11. formatResponse() → ["I found the issue in auth.ts line 42..."] (under 2000 chars)
12. channel.send(chunks[0])
13. Emit discord:message:sent event → UI gets notified
```

## Error Handling

| Scenario | Handling |
|----------|----------|
| Bot token invalid | Log error, don't crash gateway, emit discord:error |
| Agent busy (already running) | Reply "Agent is currently busy, please wait" |
| Agent not found | Reply "No agent configured for this channel" |
| Agent timeout | Reply with partial output + "⏱️ Timed out" |
| Discord API rate limit | discord.js handles automatically |
| Message too long (>2000) | Chunk into multiple messages |
| Network disconnect | discord.js auto-reconnects |

## Dependency

One new dependency: `discord.js` (v14+)

```json
"discord.js": "^14.16.0"
```

## UI Changes (future, not in initial scope)

The initial implementation is backend-only. UI views for Discord management (channel binding, status, message log) can be added later. The WebSocket events are wired up from day one so the UI can subscribe when ready.

## Testing Strategy

1. **Unit tests**: Router logic, formatter chunking, session key generation
2. **Integration test**: Mock discord.js Client, verify message → agent dispatch → response flow
3. **Manual test**: Real Discord bot in a test server

## Security Considerations

- Bot token stored in config file (same security model as auth password hash) or env var
- Guild/user allowlists prevent unauthorized access
- `requireMention: true` default prevents bot from processing every guild message
- Agent runs with existing `--dangerously-skip-permissions` (same as all Claude Pulse agents)
- No sensitive data exposed in Discord responses (agent controls what it outputs)

## Out of Scope (future enhancements)

- File/image attachments in messages
- Slash commands (`/run`, `/status`, `/agents`)
- Voice channel support
- Reaction-based interactions
- Streaming/editing responses (edit message as agent generates)
- Per-user session isolation within a channel
- Discord Components (buttons, select menus)
