import { execSync } from "node:child_process";

const EXEC_OPTS: { encoding: "utf-8"; stdio: ["pipe", "pipe", "pipe"] } = {
  encoding: "utf-8",
  stdio: ["pipe", "pipe", "pipe"],
};

/**
 * Check whether a tmux session with the given name exists.
 */
export function sessionExists(name: string): boolean {
  try {
    execSync(`tmux has-session -t ${shellEscape(name)}`, EXEC_OPTS);
    return true;
  } catch {
    return false;
  }
}

/**
 * Create a new detached tmux session.
 */
export function createSession(name: string): void {
  try {
    execSync(`tmux new-session -d -s ${shellEscape(name)}`, EXEC_OPTS);
  } catch (err) {
    throw new Error(`Failed to create tmux session "${name}": ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Find the next unused window index in a tmux session.
 */
function findNextFreeIndex(session: string): number {
  const windows = listWindows(session);
  const used = new Set(windows.map((w) => w.index));
  let idx = 0;
  while (used.has(idx)) idx++;
  return idx;
}

/**
 * Create a new window inside an existing tmux session.
 * Explicitly targets a free window index to avoid "index N in use" errors.
 * Returns the window index.
 */
export function createWindow(session: string, windowName: string): number {
  const idx = findNextFreeIndex(session);
  try {
    execSync(
      `tmux new-window -t ${shellEscape(session)}:${idx} -n ${shellEscape(windowName)}`,
      EXEC_OPTS,
    );
    return idx;
  } catch (err) {
    throw new Error(`Failed to create tmux window "${windowName}": ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Rename a specific window in a tmux session.
 */
export function renameWindow(session: string, windowIndex: number, newName: string): void {
  try {
    execSync(
      `tmux rename-window -t ${shellEscape(session)}:${windowIndex} ${shellEscape(newName)}`,
      EXEC_OPTS,
    );
  } catch {
    // Window may not exist — ignore
  }
}

/**
 * Kill a specific window in a tmux session.
 */
export function killWindow(session: string, windowIndex: number): void {
  try {
    execSync(`tmux kill-window -t ${shellEscape(session)}:${windowIndex}`, EXEC_OPTS);
  } catch {
    // Window may already be gone — ignore
  }
}

/**
 * Send keystrokes to a tmux target (session:window) followed by Enter.
 * Uses -l for literal text and C-m (carriage return) instead of Enter
 * for compatibility with TUI applications like Claude CLI.
 */
export function sendKeys(target: string, keys: string): void {
  try {
    const escaped = shellEscape(target);
    // Send literal text (-l flag avoids key name interpretation)
    execSync(`tmux send-keys -t ${escaped} -l ${shellEscape(keys)}`, EXEC_OPTS);
    // Send carriage return (C-m) — works with TUI apps where 'Enter' may not
    execSync(`tmux send-keys -t ${escaped} C-m`, EXEC_OPTS);
  } catch (err) {
    throw new Error(`Failed to send keys to "${target}": ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Send a slash command to a Claude CLI running in a tmux pane.
 * Claude CLI shows autocomplete for slash commands, so we need:
 * 1. Send literal text (-l)
 * 2. Tab to accept the autocomplete suggestion
 * 3. C-m (carriage return) to execute
 */
export function sendSlashCommand(target: string, command: string): void {
  try {
    const escaped = shellEscape(target);
    // Send the full slash command as literal text
    execSync(`tmux send-keys -t ${escaped} -l ${shellEscape(command)}`, EXEC_OPTS);
    // Wait for autocomplete dropdown to appear
    execSync("sleep 0.5", EXEC_OPTS);
    // Escape to dismiss autocomplete (keeps the typed text intact)
    execSync(`tmux send-keys -t ${escaped} Escape`, EXEC_OPTS);
    execSync("sleep 0.3", EXEC_OPTS);
    // C-m (carriage return) to execute the command
    execSync(`tmux send-keys -t ${escaped} C-m`, EXEC_OPTS);
  } catch (err) {
    throw new Error(`Failed to send slash command to "${target}": ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * List all windows in a tmux session.
 */
export function listWindows(session: string): Array<{ index: number; name: string; active: boolean }> {
  try {
    const output = execSync(
      `tmux list-windows -t ${shellEscape(session)} -F '#{window_index}|#{window_name}|#{window_active}'`,
      EXEC_OPTS,
    );
    return output
      .trim()
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => {
        const [index, name, active] = line.split("|");
        return {
          index: parseInt(index, 10),
          name: name ?? "",
          active: active === "1",
        };
      });
  } catch {
    return [];
  }
}

/**
 * Get the PID of the pane process in a specific tmux window.
 */
export function getPanePid(session: string, windowIndex: number): number | null {
  try {
    const output = execSync(
      `tmux list-panes -t ${shellEscape(session)}:${windowIndex} -F '#{pane_pid}'`,
      EXEC_OPTS,
    );
    const pid = parseInt(output.trim(), 10);
    return Number.isNaN(pid) ? null : pid;
  } catch {
    return null;
  }
}

/**
 * Check if a process with the given PID is still alive.
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Get the currently running command name in a tmux pane.
 */
export function getRunningCommand(session: string, windowIndex: number): string | null {
  try {
    const output = execSync(
      `tmux list-panes -t ${shellEscape(session)}:${windowIndex} -F '#{pane_current_command}'`,
      EXEC_OPTS,
    );
    const cmd = output.trim();
    return cmd.length > 0 ? cmd : null;
  } catch {
    return null;
  }
}

/**
 * Wait for the running command in a tmux pane to match one of the given names.
 * Polls every `intervalMs` until `timeoutMs` is reached.
 * Returns true if matched, false if timed out.
 */
export function waitForCommand(
  session: string,
  windowIndex: number,
  commandNames: string[],
  timeoutMs = 30000,
  intervalMs = 500,
): Promise<boolean> {
  const lower = commandNames.map((c) => c.toLowerCase());
  return new Promise((resolve) => {
    const start = Date.now();
    const check = () => {
      const cmd = getRunningCommand(session, windowIndex);
      if (cmd && lower.some((name) => cmd.toLowerCase().includes(name))) {
        resolve(true);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(check, intervalMs);
    };
    check();
  });
}

/**
 * Extract the Claude Code remote-control URL from tmux pane content.
 * Looks for https://claude.ai/code/session_... pattern.
 */
export function extractRemoteUrl(session: string, windowIndex: number): string | null {
  const content = capturePaneContent(session, windowIndex);
  const match = content.match(/https:\/\/claude\.ai\/code\/\S+/);
  return match ? match[0] : null;
}

/**
 * Capture the visible content of a tmux pane.
 */
export function capturePaneContent(session: string, windowIndex: number): string {
  try {
    return execSync(
      `tmux capture-pane -t ${shellEscape(session)}:${windowIndex} -p`,
      EXEC_OPTS,
    );
  } catch {
    return "";
  }
}

/**
 * Wait for specific text to appear in the tmux pane content.
 * Uses `tmux capture-pane -p` to read the visible terminal output.
 * Returns true if the text appeared, false if timed out.
 */
export function waitForPaneContent(
  session: string,
  windowIndex: number,
  searchText: string,
  timeoutMs = 30000,
  intervalMs = 500,
): Promise<boolean> {
  return new Promise((resolve) => {
    const start = Date.now();
    const check = () => {
      const content = capturePaneContent(session, windowIndex);
      if (content.includes(searchText)) {
        resolve(true);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(check, intervalMs);
    };
    check();
  });
}

/**
 * Escape a string for safe use in shell commands.
 */
function shellEscape(str: string): string {
  return `'${str.replace(/'/g, "'\\''")}'`;
}
