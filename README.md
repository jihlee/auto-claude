# Claude Pulse

Heart beating agent management tool that orchestrates Claude Code CLI agents with a web-based control gateway UI.

Inspired by [OpenClaw](https://github.com/openclaw/openclaw) - simplified to focus on agent heartbeats and Claude Code CLI integration.

## Architecture

```
┌─────────────────────────────┐
│     Gateway UI (Lit+Vite)   │  Web dashboard
│  - Agent dashboard          │
│  - Heartbeat monitor        │
│  - Log viewer               │
│  - Configuration            │
└─────────────┬───────────────┘
              │ WebSocket
┌─────────────▼───────────────┐
│      Gateway Server         │  Node.js WS + HTTP
│  - Agent Manager            │
│  - Heartbeat Scheduler      │
│  - Process Supervisor       │
│  - Session Store            │
└─────────────┬───────────────┘
              │ child_process.spawn
┌─────────────▼───────────────┐
│    Claude Code CLI          │  claude -p --output-format json
└─────────────────────────────┘
```

## Quick Start

```bash
# Install dependencies
npm install
cd ui && npm install && cd ..

# Build UI
npm run build:ui

# Add an agent
npx tsx src/cli.ts agent add --name my-agent --model sonnet --interval 10

# Start the gateway
npx tsx src/cli.ts start
```

Open http://127.0.0.1:18888 in your browser.

## CLI Commands

```bash
# Gateway
claude-pulse start [--port 18888] [--host 127.0.0.1]

# Agents
claude-pulse agent add --name <name> [--model sonnet] [--interval 30]
claude-pulse agent list
claude-pulse agent remove <id>
claude-pulse agent run <id> --prompt "your prompt"

# Status
claude-pulse status
```

## How Heartbeat Works

1. Each agent has a `HEARTBEAT.md` file in its workspace (`~/.claude-pulse/agents/<id>/workspace/HEARTBEAT.md`)
2. The heartbeat runner fires periodically (configurable per agent)
3. It reads `HEARTBEAT.md` and sends its contents to Claude Code CLI
4. If Claude responds with `HEARTBEAT_OK`, nothing to report - the response is suppressed
5. If Claude responds with substantive content, it's logged and visible in the UI

Edit `HEARTBEAT.md` to give your agents periodic tasks:

```markdown
# Heartbeat Tasks

- Check if there are any failing tests in ~/projects/my-app
- Summarize any new issues in the GitHub repo
- Remind me about the 3pm meeting
```

## Gateway API

### REST Endpoints
- `GET /health` - System health
- `GET /api/status` - Full status
- `GET /api/agents` - Agent list
- `GET /api/logs` - Run logs

### WebSocket Protocol (ws://127.0.0.1:18888)

JSON-RPC style framing:

```json
// Request
{ "type": "req", "id": "1", "method": "agents.list" }

// Response
{ "type": "res", "id": "1", "ok": true, "payload": [...] }

// Event (broadcast)
{ "type": "event", "event": "agent", "payload": {...} }
```

Methods: `health`, `status`, `agents.list`, `agents.create`, `agents.update`, `agents.remove`, `agents.run`, `agents.abort`, `heartbeat.trigger`, `heartbeat.schedules`, `logs.list`, `workspace.read`, `workspace.write`, `config.get`, `config.set`, `methods`

## Configuration

Stored at `~/.claude-pulse/config.json`:

```json
{
  "gateway": {
    "port": 18888,
    "host": "127.0.0.1",
    "auth": {}
  },
  "agents": [
    {
      "id": "abc123",
      "name": "my-agent",
      "model": "sonnet",
      "heartbeat": {
        "enabled": true,
        "intervalMinutes": 30
      }
    }
  ]
}
```

## Tech Stack

- **Backend**: TypeScript, Node.js, Express v5, WebSocket (ws)
- **Frontend**: Lit (Web Components), Vite
- **CLI**: Commander.js
- **Agent Runtime**: Claude Code CLI via child_process.spawn

## Prerequisites

- Node.js >= 20
- Claude Code CLI installed (`npm install -g @anthropic-ai/claude-code`)
- Valid Anthropic API key configured for Claude Code

## License

MIT
