import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { loadConfig, saveConfig } from "../config/store.js";
import { syslog } from "./system-log.js";

const SCRYPT_KEYLEN = 64;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

interface Session {
  token: string;
  createdAt: number;
}

const sessions = new Map<string, Session>();

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN);
  const expected = Buffer.from(hash, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export function isSetupDone(): boolean {
  const config = loadConfig();
  return !!(config.gateway.auth.username && config.gateway.auth.passwordHash);
}

export function createUser(username: string, password: string): boolean {
  if (isSetupDone()) return false;
  const config = loadConfig();
  config.gateway.auth.username = username;
  config.gateway.auth.passwordHash = hashPassword(password);
  // Clear the old token field
  config.gateway.auth.token = undefined;
  saveConfig(config);
  syslog.info("auth", `User account created: ${username}`);
  return true;
}

export function login(username: string, password: string): string | null {
  const config = loadConfig();
  if (!config.gateway.auth.username || !config.gateway.auth.passwordHash) return null;
  if (config.gateway.auth.username !== username) return null;
  if (!verifyPassword(password, config.gateway.auth.passwordHash)) return null;

  const token = randomBytes(32).toString("hex");
  sessions.set(token, { token, createdAt: Date.now() });
  syslog.info("auth", `User logged in: ${username}`);
  return token;
}

export function validateSession(token: string): boolean {
  const session = sessions.get(token);
  if (!session) return false;
  if (Date.now() - session.createdAt > SESSION_TTL_MS) {
    sessions.delete(token);
    return false;
  }
  return true;
}

export function logout(token: string): void {
  sessions.delete(token);
}

// Clean expired sessions periodically
setInterval(() => {
  const now = Date.now();
  for (const [token, session] of sessions) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      sessions.delete(token);
    }
  }
}, 60 * 60 * 1000); // every hour
