import { readdirSync, existsSync, readFileSync, statSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { execSync } from "node:child_process";
import { homedir } from "node:os";

export interface DiscoveredProject {
  name: string;
  localPath: string;
  githubRepo?: string;
  description?: string;
  source: "cwd" | "scan" | "claude";
}

/**
 * Auto-detect project info from a given directory.
 * Reads package.json, Cargo.toml, go.mod, pyproject.toml for name/description.
 * Reads git remote for githubRepo.
 */
export function detectProject(dir: string): DiscoveredProject {
  const absDir = dir.startsWith("/") ? dir : join(process.cwd(), dir);

  let name = basename(absDir);
  let description: string | undefined;
  let githubRepo: string | undefined;

  // Try package.json
  const pkgPath = join(absDir, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
      if (pkg.name) name = pkg.name;
      if (pkg.description) description = pkg.description;
    } catch { /* ignore */ }
  }

  // Try Cargo.toml (basic parsing)
  const cargoPath = join(absDir, "Cargo.toml");
  if (existsSync(cargoPath)) {
    try {
      const content = readFileSync(cargoPath, "utf-8");
      const nameMatch = content.match(/^name\s*=\s*"(.+?)"/m);
      const descMatch = content.match(/^description\s*=\s*"(.+?)"/m);
      if (nameMatch) name = nameMatch[1];
      if (descMatch) description = descMatch[1];
    } catch { /* ignore */ }
  }

  // Try pyproject.toml
  const pyprojectPath = join(absDir, "pyproject.toml");
  if (existsSync(pyprojectPath)) {
    try {
      const content = readFileSync(pyprojectPath, "utf-8");
      const nameMatch = content.match(/^name\s*=\s*"(.+?)"/m);
      const descMatch = content.match(/^description\s*=\s*"(.+?)"/m);
      if (nameMatch) name = nameMatch[1];
      if (descMatch) description = descMatch[1];
    } catch { /* ignore */ }
  }

  // Try git remote
  try {
    const remote = execSync("git remote get-url origin", {
      cwd: absDir,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
    githubRepo = parseGitRemote(remote);
  } catch { /* not a git repo or no remote */ }

  return { name, localPath: absDir, githubRepo, description, source: "cwd" };
}

/**
 * Scan a directory for subdirectories that are git repos.
 * Only scans 1 level deep.
 */
export function scanDirectory(rootDir: string): DiscoveredProject[] {
  const absRoot = rootDir.startsWith("/") ? rootDir : join(process.cwd(), rootDir);
  if (!existsSync(absRoot)) return [];

  const results: DiscoveredProject[] = [];

  try {
    const entries = readdirSync(absRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith(".")) continue;

      const fullPath = join(absRoot, entry.name);
      const gitDir = join(fullPath, ".git");

      if (existsSync(gitDir)) {
        const project = detectProject(fullPath);
        project.source = "scan";
        results.push(project);
      }
    }
  } catch { /* ignore read errors */ }

  return results;
}

/**
 * Discover projects from ~/.claude/projects directory.
 * Each subdirectory name is an encoded path (/ replaced with -).
 * Uses DP to decode ambiguous paths back to real directories.
 */
export function discoverClaudeProjects(): DiscoveredProject[] {
  const claudeProjectsDir = join(homedir(), ".claude", "projects");
  if (!existsSync(claudeProjectsDir)) return [];

  const results: DiscoveredProject[] = [];

  try {
    const entries = readdirSync(claudeProjectsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;

      const decoded = decodeClaudePath(entry.name);
      if (decoded && existsSync(decoded)) {
        const project = detectProject(decoded);
        project.source = "claude";
        results.push(project);
      }
    }
  } catch { /* ignore */ }

  // Deduplicate by localPath
  const seen = new Set<string>();
  return results.filter((p) => {
    if (seen.has(p.localPath)) return false;
    seen.add(p.localPath);
    return true;
  });
}

/**
 * Decode a ~/.claude/projects directory name back to a real filesystem path.
 * The encoding replaces / with -, so decoding is ambiguous when dir names contain dashes.
 * Uses DP to try all valid slash/dash placements and returns the first existing directory.
 *
 * Filters out worktree paths (those containing "--claude-worktrees-").
 */
export function decodeClaudePath(encoded: string): string | null {
  // Skip worktree directories
  if (encoded.includes("--claude-worktrees-")) return null;

  // Remove leading dash(es)
  const s = encoded.replace(/^-+/, "");
  const parts = s.split("-");
  if (parts.length === 0) return null;

  // dp[i] = set of possible path strings using parts[0..i]
  const dp: Set<string>[] = Array.from({ length: parts.length }, () => new Set());
  dp[0].add("/" + parts[0]);

  for (let i = 1; i < parts.length; i++) {
    for (const prevPath of dp[i - 1]) {
      // Option 1: new path segment (/ separator)
      dp[i].add(prevPath + "/" + parts[i]);

      // Option 2: extend current segment (- separator)
      const parent = dirname(prevPath);
      const base = basename(prevPath);
      dp[i].add(parent + "/" + base + "-" + parts[i]);
    }
  }

  // Find first candidate that exists as a directory
  for (const candidate of dp[parts.length - 1]) {
    try {
      if (statSync(candidate).isDirectory()) return candidate;
    } catch { /* doesn't exist */ }
  }

  return null;
}

/**
 * Parse a git remote URL into owner/repo format.
 */
function parseGitRemote(remote: string): string | undefined {
  // SSH: git@github.com:owner/repo.git
  const sshMatch = remote.match(/git@github\.com:(.+?)(?:\.git)?$/);
  if (sshMatch) return sshMatch[1];

  // HTTPS: https://github.com/owner/repo.git
  const httpsMatch = remote.match(/github\.com\/(.+?)(?:\.git)?$/);
  if (httpsMatch) return httpsMatch[1];

  return undefined;
}
