Build the backend, deploy to daemon, and verify health.

Steps:
1. Run `bun run build` in the project root
2. Copy all files from `dist/` to `~/daemons/claude-pulse/dist/` (remove stale files first with `rm -f ~/daemons/claude-pulse/dist/*.js ~/daemons/claude-pulse/dist/*.map`)
3. Run `systemctl --user restart claude-pulse`
4. Wait 2 seconds, then run `systemctl --user is-active claude-pulse`
5. If active, report success. If failed, show the last 20 lines of `journalctl --user -u claude-pulse --no-pager -n 20`

This is for fast backend-only iteration. For a full deploy including UI, use `./scripts/install.sh` instead.
