/**
 * Test server setup — starts a real GatewayServer with isolated config.
 * Uses dynamic imports to ensure CLAUDE_PULSE_HOME is set before any
 * source modules evaluate their paths.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Set env BEFORE any source modules are imported
const testHome = mkdtempSync(join(tmpdir(), "claude-pulse-test-"));
process.env.CLAUDE_PULSE_HOME = testHome;

// Re-export helpers (these don't import paths.ts)
export { setupAuthAndGetToken, createAuthenticatedWsClient } from "./helpers.js";

let server: any;
const TEST_PORT = 19000 + Math.floor(Math.random() * 1000);

export { TEST_PORT, testHome };

export async function startTestServer(): Promise<void> {
  // Dynamic imports ensure CLAUDE_PULSE_HOME is set before paths.ts evaluates
  const { GatewayServer } = await import("../src/gateway/server.js");
  const { AgentManager } = await import("../src/agents/manager.js");
  const { ProjectManager } = await import("../src/projects/manager.js");
  const { RemoteSessionManager } = await import("../src/remote-sessions/manager.js");

  AgentManager.getInstance().initialize();
  ProjectManager.getInstance().initialize();
  RemoteSessionManager.getInstance().initialize();

  server = new GatewayServer({ port: TEST_PORT, host: "127.0.0.1" });
  await server.start();
}

export async function stopTestServer(): Promise<void> {
  if (server) {
    await server.stop();
  }
  try {
    rmSync(testHome, { recursive: true, force: true });
  } catch {
    // best effort
  }
}

export async function getTestClient() {
  const { setupAuthAndGetToken } = await import("./helpers.js");
  const { createAuthenticatedWsClient } = await import("./helpers.js");
  const token = await setupAuthAndGetToken(TEST_PORT);
  return createAuthenticatedWsClient(TEST_PORT, token);
}
