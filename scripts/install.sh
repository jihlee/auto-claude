#!/usr/bin/env bash
set -euo pipefail

# ── Claude Pulse Installer ──
# Builds and deploys Claude Pulse as a systemd user service.
#
# Usage:
#   ./scripts/install.sh              # install / update
#   ./scripts/install.sh uninstall    # remove service + files

DEPLOY_DIR="${CLAUDE_PULSE_DIR:-$HOME/daemons/claude-pulse}"
SERVICE_NAME="claude-pulse"
PORT="${CLAUDE_PULSE_PORT:-18888}"
HOST="${CLAUDE_PULSE_HOST:-0.0.0.0}"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
BUN="$(command -v bun 2>/dev/null || echo "$HOME/.bun/bin/bun")"

# Colors
green() { printf '\033[32m%s\033[0m\n' "$*"; }
yellow() { printf '\033[33m%s\033[0m\n' "$*"; }
red() { printf '\033[31m%s\033[0m\n' "$*"; }

# ── Uninstall ──
if [[ "${1:-}" == "uninstall" ]]; then
  yellow "Uninstalling $SERVICE_NAME..."
  systemctl --user stop "$SERVICE_NAME" 2>/dev/null || true
  systemctl --user disable "$SERVICE_NAME" 2>/dev/null || true
  rm -f "$HOME/.config/systemd/user/${SERVICE_NAME}.service"
  systemctl --user daemon-reload
  rm -rf "$DEPLOY_DIR"
  green "Uninstalled. Data in ~/.claude-pulse/ was preserved."
  exit 0
fi

# ── Preflight ──
if [[ ! -x "$BUN" ]]; then
  red "bun not found. Install it: curl -fsSL https://bun.sh/install | bash"
  exit 1
fi

CLAUDE="$(command -v claude 2>/dev/null)"
if [[ -z "$CLAUDE" ]]; then
  red "claude not found. Install it: https://docs.anthropic.com/en/docs/claude-code"
  exit 1
fi
CLAUDE_DIR="$(dirname "$CLAUDE")"

if [[ ! -f "$PROJECT_DIR/package.json" ]]; then
  red "Run this script from the project root: ./scripts/install.sh"
  exit 1
fi

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  Claude Pulse Installer"
echo "  Deploy to: $DEPLOY_DIR"
echo "  Port:      $PORT"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo

# ── Build ──
yellow "Building backend..."
cd "$PROJECT_DIR"
"$BUN" install --frozen-lockfile 2>/dev/null || "$BUN" install
"$BUN" run build

yellow "Building UI..."
cd "$PROJECT_DIR/ui"
"$BUN" install --frozen-lockfile 2>/dev/null || "$BUN" install
"$BUN" run build
cd "$PROJECT_DIR"

# ── Deploy ──
yellow "Deploying to $DEPLOY_DIR..."
mkdir -p "$DEPLOY_DIR/dist"
mkdir -p "$DEPLOY_DIR/ui/dist"

# Backend dist (clean old build)
rm -rf "$DEPLOY_DIR/dist/"*
cp -r "$PROJECT_DIR/dist/"* "$DEPLOY_DIR/dist/"

# UI dist (clean old build to avoid stale hashed assets)
rm -rf "$DEPLOY_DIR/ui/dist/"*
cp -r "$PROJECT_DIR/ui/dist/"* "$DEPLOY_DIR/ui/dist/"

# Minimal package.json for bun to resolve dependencies
cp "$PROJECT_DIR/package.json" "$DEPLOY_DIR/package.json"

# Install production dependencies only
cd "$DEPLOY_DIR"
"$BUN" install --production 2>/dev/null || "$BUN" install
cd "$PROJECT_DIR"

# ── systemd user service ──
yellow "Setting up systemd user service..."
mkdir -p "$HOME/.config/systemd/user"

cat > "$HOME/.config/systemd/user/${SERVICE_NAME}.service" <<UNIT
[Unit]
Description=Claude Pulse — Agent Orchestration Gateway
After=network.target

[Service]
Type=simple
WorkingDirectory=$DEPLOY_DIR
ExecStart=$BUN run $DEPLOY_DIR/dist/cli.js start --port $PORT --host $HOST
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production
Environment=PATH=$CLAUDE_DIR:$HOME/.bun/bin:/usr/local/bin:/usr/bin:/bin

[Install]
WantedBy=default.target
UNIT

systemctl --user daemon-reload
systemctl --user enable "$SERVICE_NAME"

# ── (Re)start ──
yellow "Starting $SERVICE_NAME..."
systemctl --user restart "$SERVICE_NAME"

# Wait a moment for startup
sleep 2

if systemctl --user is-active --quiet "$SERVICE_NAME"; then
  echo
  green "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  green "  Claude Pulse is running!"
  green "  UI:   http://localhost:$PORT"
  green "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo
  echo "  Useful commands:"
  echo "    systemctl --user status  $SERVICE_NAME"
  echo "    systemctl --user restart $SERVICE_NAME"
  echo "    systemctl --user stop    $SERVICE_NAME"
  echo "    journalctl --user -u $SERVICE_NAME -f"
  echo
  echo "  Update:"
  echo "    ./scripts/install.sh"
  echo
  echo "  Uninstall:"
  echo "    ./scripts/install.sh uninstall"
else
  red "Service failed to start. Check logs:"
  echo "  journalctl --user -u $SERVICE_NAME --no-pager -n 30"
  exit 1
fi
