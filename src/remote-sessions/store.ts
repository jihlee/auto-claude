import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { paths } from "../config/paths.js";
import type { RemoteSession } from "./types.js";

const STORE_PATH = join(paths.home, "remote-sessions.json");

export function loadRemoteSessions(): RemoteSession[] {
  if (!existsSync(STORE_PATH)) return [];
  try {
    return JSON.parse(readFileSync(STORE_PATH, "utf-8"));
  } catch {
    return [];
  }
}

export function saveRemoteSessions(sessions: RemoteSession[]): void {
  writeFileSync(STORE_PATH, JSON.stringify(sessions, null, 2));
}
