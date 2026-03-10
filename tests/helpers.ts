import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";

// Each test suite gets an isolated data directory and random port
let testPort = 19000 + Math.floor(Math.random() * 1000);

export function getNextPort(): number {
  return testPort++;
}

export function createTempHome(): string {
  return mkdtempSync(join(tmpdir(), "claude-pulse-test-"));
}

export function cleanupTempHome(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // best effort
  }
}

/**
 * Create a WebSocket client that connects and authenticates.
 * Returns the authenticated ws + helper to send requests.
 */
export async function createAuthenticatedWsClient(
  port: number,
  sessionToken: string
): Promise<{
  ws: WebSocket;
  request: (method: string, params?: unknown) => Promise<any>;
  waitForEvent: (event: string, timeout?: number) => Promise<any>;
  close: () => void;
}> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  let msgId = 0;
  const pending = new Map<
    string,
    { resolve: (v: any) => void; reject: (e: Error) => void }
  >();
  const eventQueue = new Map<string, ((payload: any) => void)[]>();

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("WS connection timeout")),
      5000
    );
    ws.on("open", () => clearTimeout(timeout));
    ws.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    ws.on("message", (data) => {
      const frame = JSON.parse(data.toString());

      if (frame.type === "event" && frame.event === "connect.challenge") {
        // Respond to challenge with auth
        ws.send(
          JSON.stringify({
            type: "req",
            id: "auth",
            method: "connect",
            params: { sessionToken },
          })
        );
        return;
      }

      if (frame.type === "res" && frame.id === "auth") {
        if (frame.ok) {
          resolve();
        } else {
          reject(new Error("Auth failed: " + frame.error?.message));
        }
        return;
      }

      if (frame.type === "res") {
        const p = pending.get(frame.id);
        if (p) {
          pending.delete(frame.id);
          if (frame.ok) {
            p.resolve(frame.payload);
          } else {
            p.reject(new Error(frame.error?.message ?? "Request failed"));
          }
        }
        return;
      }

      if (frame.type === "event") {
        const handlers = eventQueue.get(frame.event);
        if (handlers && handlers.length > 0) {
          const handler = handlers.shift()!;
          handler(frame.payload);
        }
      }
    });
  });

  return {
    ws,
    request: (method: string, params?: unknown) => {
      return new Promise((resolve, reject) => {
        const id = String(++msgId);
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Request timeout: ${method}`));
        }, 10000);
        pending.set(id, {
          resolve: (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
        });
        ws.send(JSON.stringify({ type: "req", id, method, params }));
      });
    },
    waitForEvent: (event: string, timeout = 5000) => {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Event timeout: ${event}`)),
          timeout
        );
        if (!eventQueue.has(event)) eventQueue.set(event, []);
        eventQueue.get(event)!.push((payload) => {
          clearTimeout(timer);
          resolve(payload);
        });
      });
    },
    close: () => {
      ws.close();
    },
  };
}

/**
 * Setup auth account and get a session token via HTTP.
 */
export async function setupAuthAndGetToken(
  port: number,
  username = "testadmin",
  password = "testpassword123"
): Promise<string> {
  const base = `http://127.0.0.1:${port}`;

  // Check if setup needed
  const statusRes = await fetch(`${base}/api/auth/status`);
  const status = await statusRes.json();

  if (status.needsSetup) {
    const setupRes = await fetch(`${base}/api/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const setupData = await setupRes.json();
    if (setupData.token) return setupData.token;
  }

  // Already set up, login
  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  const loginData = await loginRes.json();
  return loginData.token;
}
