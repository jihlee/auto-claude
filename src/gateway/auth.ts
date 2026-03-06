import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { loadConfig, saveConfig } from "../config/store.js";
import { syslog } from "./system-log.js";

const scryptAsync = promisify(scrypt);
const SCRYPT_KEYLEN = 64;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

interface Session {
  token: string;
  createdAt: number;
}

const sessions = new Map<string, Session>();
let cleanupTimer: ReturnType<typeof setInterval> | null = null;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const hash = (await scryptAsync(password, salt, SCRYPT_KEYLEN) as Buffer).toString("hex");
  return `${salt}:${hash}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN) as Buffer;
  const expected = Buffer.from(hash, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export function isSetupDone(): boolean {
  const config = loadConfig();
  return !!(config.gateway.auth.username && config.gateway.auth.passwordHash);
}

export async function createUser(username: string, password: string): Promise<boolean> {
  if (isSetupDone()) return false;
  const config = loadConfig();
  config.gateway.auth.username = username;
  config.gateway.auth.passwordHash = await hashPassword(password);
  // Clear the old token field
  config.gateway.auth.token = undefined;
  saveConfig(config);
  syslog.info("auth", `User account created: ${username}`);
  return true;
}

export async function login(username: string, password: string): Promise<string | null> {
  const config = loadConfig();
  if (!config.gateway.auth.username || !config.gateway.auth.passwordHash) return null;
  if (config.gateway.auth.username !== username) return null;
  if (!(await verifyPassword(password, config.gateway.auth.passwordHash))) return null;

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
export function startSessionCleanup(): void {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [token, session] of sessions) {
      if (now - session.createdAt > SESSION_TTL_MS) {
        sessions.delete(token);
      }
    }
  }, 60 * 60 * 1000); // every hour
}

export function stopSessionCleanup(): void {
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
}

// Start cleanup on module load
startSessionCleanup();
