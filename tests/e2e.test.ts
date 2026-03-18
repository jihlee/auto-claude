import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { WebSocket } from "ws";
import {
  startTestServer,
  stopTestServer,
  getTestClient,
  TEST_PORT,
  testHome,
} from "./setup.js";

const BASE_URL = () => `http://127.0.0.1:${TEST_PORT}`;

beforeAll(async () => {
  await startTestServer();
}, 15000);

afterAll(async () => {
  await stopTestServer();
}, 10000);

// ─── Auth & Connection ───

describe("Auth and Connection", () => {
  it("GET /health returns status ok", async () => {
    const res = await fetch(`${BASE_URL()}/health`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("ok");
    expect(typeof data.uptime).toBe("number");
    expect(typeof data.agents).toBe("number");
  });

  it("GET /api/auth/status shows needsSetup initially", async () => {
    const res = await fetch(`${BASE_URL()}/api/auth/status`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(typeof data.needsSetup).toBe("boolean");
  });

  it("POST /api/auth/setup creates account and returns token", async () => {
    // This may already be set up, in which case we'll get 409
    const res = await fetch(`${BASE_URL()}/api/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "testadmin",
        password: "testpassword123",
      }),
    });
    const data = await res.json();
    // Either 200 (first time) or 409 (already exists)
    if (res.status === 200) {
      expect(data.ok).toBe(true);
      expect(typeof data.token).toBe("string");
    } else {
      expect(res.status).toBe(409);
    }
  });

  it("POST /api/auth/login with valid creds returns token", async () => {
    // Ensure setup is done first
    await fetch(`${BASE_URL()}/api/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "testadmin",
        password: "testpassword123",
      }),
    });

    const res = await fetch(`${BASE_URL()}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "testadmin",
        password: "testpassword123",
      }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(typeof data.token).toBe("string");
    expect(data.token.length).toBeGreaterThan(0);
  });

  it("POST /api/auth/login with invalid creds returns 401", async () => {
    const res = await fetch(`${BASE_URL()}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "testadmin",
        password: "wrongpassword",
      }),
    });
    expect(res.status).toBe(401);
  });

  it("POST /api/auth/login with missing fields returns 400", async () => {
    const res = await fetch(`${BASE_URL()}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("WebSocket connection with valid token authenticates", async () => {
    const client = await getTestClient();
    // If we got here, auth succeeded
    const health = await client.request("health");
    expect(health.status).toBe("ok");
    client.close();
  });

  it("WebSocket connection without token is rejected", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
    const closed = await new Promise<boolean>((resolve) => {
      ws.on("message", (data) => {
        const frame = JSON.parse(data.toString());
        if (frame.type === "event" && frame.event === "connect.challenge") {
          // Send invalid token
          ws.send(
            JSON.stringify({
              type: "req",
              id: "auth",
              method: "connect",
              params: { sessionToken: "invalid-token" },
            })
          );
        }
      });
      ws.on("close", () => resolve(true));
      setTimeout(() => resolve(false), 5000);
    });
    expect(closed).toBe(true);
  });

  it("Unauthenticated WS request is rejected", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
    const result = await new Promise<string>((resolve) => {
      ws.on("open", () => {
        // Try to send a request before auth
        ws.send(
          JSON.stringify({
            type: "req",
            id: "1",
            method: "agents.list",
          })
        );
      });
      ws.on("message", (data) => {
        const frame = JSON.parse(data.toString());
        if (frame.type === "event" && frame.event === "connect.challenge") {
          // Skip challenge, wait for our req response
          return;
        }
        if (frame.type === "res" && frame.id === "1") {
          resolve(frame.ok ? "ok" : "error");
          ws.close();
        }
      });
      setTimeout(() => {
        resolve("timeout");
        ws.close();
      }, 3000);
    });
    expect(result).toBe("error");
  });
});

// ─── Agent Management ───

describe("Agent Management", () => {
  let client: Awaited<ReturnType<typeof getTestClient>>;
  let createdAgentId: string;

  beforeAll(async () => {
    client = await getTestClient();
  });

  afterAll(() => client?.close());

  it("agents.list returns array", async () => {
    const agents = await client.request("agents.list");
    expect(Array.isArray(agents)).toBe(true);
  });

  it("agents.create creates a new agent", async () => {
    // agents.create returns { id, name }
    const result = await client.request("agents.create", {
      name: "Test Agent",
      model: "sonnet",
      role: "custom",
    });
    expect(result).toBeDefined();
    expect(result.id).toBeDefined();
    expect(result.name).toBe("Test Agent");
    createdAgentId = result.id;
  });

  it("agents.get returns the created agent", async () => {
    // agents.get returns full AgentState { config, status, ... }
    const agent = await client.request("agents.get", {
      agentId: createdAgentId,
    });
    expect(agent.config.id).toBe(createdAgentId);
    expect(agent.config.name).toBe("Test Agent");
    expect(agent.status).toBe("idle");
    expect(agent.runCount).toBe(0);
    expect(agent.heartbeatCount).toBe(0);
    expect(agent.activeCronJobId).toBeNull();
  });

  it("agents.update modifies agent config", async () => {
    // agents.update takes { agentId, ...updates } (flat, not nested)
    // returns { id, updated: true }
    const result = await client.request("agents.update", {
      agentId: createdAgentId,
      name: "Updated Agent",
      model: "opus",
    });
    expect(result.updated).toBe(true);

    // Verify via agents.get
    const agent = await client.request("agents.get", {
      agentId: createdAgentId,
    });
    expect(agent.config.name).toBe("Updated Agent");
    expect(agent.config.model).toBe("opus");
  });

  it("agents.list includes the created agent", async () => {
    const agents = await client.request("agents.list");
    const found = agents.find((a: any) => a.id === createdAgentId);
    expect(found).toBeDefined();
    expect(found.name).toBe("Updated Agent");
    expect(found.activeCronJobId).toBeNull();
  });

  it("status endpoint includes agents array with activeCronJobId", async () => {
    const status = await client.request("status");
    expect(Array.isArray(status.agents)).toBe(true);
    if (status.agents.length > 0) {
      expect("activeCronJobId" in status.agents[0]).toBe(true);
    }
  });

  it("agents.get for nonexistent agent throws NOT_FOUND", async () => {
    await expect(
      client.request("agents.get", { agentId: "nonexistent" })
    ).rejects.toThrow();
  });

  it("agents.remove deletes the agent", async () => {
    const result = await client.request("agents.remove", {
      agentId: createdAgentId,
    });
    expect(result.removed).toBe(true);

    // Verify it's gone
    const agents = await client.request("agents.list");
    const found = agents.find((a: any) => a.id === createdAgentId);
    expect(found).toBeUndefined();
  });
});

// ─── Cron Job Management ───

describe("Cron Job Management", () => {
  let client: Awaited<ReturnType<typeof getTestClient>>;
  let agentId: string;
  let cronJobId: string;

  beforeAll(async () => {
    client = await getTestClient();
    // Create an agent for cron job tests
    const result = await client.request("agents.create", {
      name: "Cron Test Agent",
      model: "haiku",
    });
    agentId = result.id;
  });

  afterAll(async () => {
    try {
      await client.request("agents.remove", { agentId });
    } catch {
      // ignore
    }
    client?.close();
  });

  it("agents.cronJobs.list returns empty array initially", async () => {
    const cronJobs = await client.request("agents.cronJobs.list", { agentId });
    expect(Array.isArray(cronJobs)).toBe(true);
    expect(cronJobs.length).toBe(0);
  });

  it("agents.cronJobs.create adds a cron job", async () => {
    const result = await client.request("agents.cronJobs.create", {
      agentId,
      name: "Test Cron",
      intervalMinutes: 30,
      taskMd: "Say hello",
      enabled: true,
    });
    expect(result).toBeDefined();

    // Get the cron jobs list to find the ID
    const cronJobs = await client.request("agents.cronJobs.list", { agentId });
    expect(cronJobs.length).toBe(1);
    cronJobId = cronJobs[0].id;
    expect(cronJobs[0].name).toBe("Test Cron");
    expect(cronJobs[0].intervalMinutes).toBe(30);
    expect(cronJobs[0].taskMd).toBe("Say hello");
    expect(cronJobs[0].enabled).toBe(true);
  });

  it("agents.cronJobs.update modifies a cron job", async () => {
    await client.request("agents.cronJobs.update", {
      agentId,
      cronJobId,
      name: "Updated Cron",
      intervalMinutes: 60,
    });

    const cronJobs = await client.request("agents.cronJobs.list", { agentId });
    const updated = cronJobs.find((cj: any) => cj.id === cronJobId);
    expect(updated.name).toBe("Updated Cron");
    expect(updated.intervalMinutes).toBe(60);
  });

  it("activeCronJobId is null when no job running", async () => {
    const agent = await client.request("agents.get", { agentId });
    expect(agent.activeCronJobId).toBeNull();
  });

  it("agents.cronJobs.remove deletes a cron job", async () => {
    await client.request("agents.cronJobs.remove", { agentId, cronJobId });
    const cronJobs = await client.request("agents.cronJobs.list", { agentId });
    expect(cronJobs.length).toBe(0);
  });
});

// ─── WebSocket Event Broadcasting ───

describe("WebSocket Event Broadcasting", () => {
  let client1: Awaited<ReturnType<typeof getTestClient>>;
  let client2: Awaited<ReturnType<typeof getTestClient>>;

  beforeAll(async () => {
    client1 = await getTestClient();
    client2 = await getTestClient();
  });

  afterAll(() => {
    client1?.close();
    client2?.close();
  });

  it("agent:created event broadcast when agent is created", async () => {
    const eventPromise = client2.waitForEvent("agent");
    const result = await client1.request("agents.create", {
      name: "Event Test Agent",
      model: "haiku",
    });
    const event = await eventPromise;
    expect(event.type).toBe("agent:created");
    expect(event.agentId).toBe(result.id);

    // Cleanup
    await client1.request("agents.remove", { agentId: result.id });
  });

  it("agent:updated event broadcast when agent is updated", async () => {
    const result = await client1.request("agents.create", {
      name: "Update Event Agent",
      model: "haiku",
    });

    // Drain the create event
    await client2.waitForEvent("agent");

    const eventPromise = client2.waitForEvent("agent");
    await client1.request("agents.update", {
      agentId: result.id,
      name: "Renamed",
    });
    const event = await eventPromise;
    expect(event.type).toBe("agent:updated");
    expect(event.agentId).toBe(result.id);

    // Cleanup
    await client1.request("agents.remove", { agentId: result.id });
  });

  it("agent:removed event broadcast when agent is removed", async () => {
    const result = await client1.request("agents.create", {
      name: "Remove Event Agent",
      model: "haiku",
    });

    // Drain the create event
    await client2.waitForEvent("agent");

    const eventPromise = client2.waitForEvent("agent");
    await client1.request("agents.remove", { agentId: result.id });
    const event = await eventPromise;
    expect(event.type).toBe("agent:removed");
    expect(event.agentId).toBe(result.id);
  });
});

// ─── Projects, Messages, Memory, Logs ───

describe("Projects, Messages, Memory, Logs", () => {
  let client: Awaited<ReturnType<typeof getTestClient>>;

  beforeAll(async () => {
    client = await getTestClient();
  });

  afterAll(() => client?.close());

  it("projects.list returns array", async () => {
    const projects = await client.request("projects.list");
    expect(Array.isArray(projects)).toBe(true);
  });

  it("projects.create and projects.get work", async () => {
    const result = await client.request("projects.create", {
      name: "Test Project",
      localPath: "/tmp/test-project",
    });
    expect(result).toBeDefined();
    const projectId = result.id;
    expect(projectId).toBeDefined();

    const project = await client.request("projects.get", { projectId });
    expect(project.name).toBe("Test Project");

    // Cleanup
    await client.request("projects.remove", { projectId });
  });

  it("messages.all returns array", async () => {
    const messages = await client.request("messages.all", { since: 0 });
    expect(Array.isArray(messages)).toBe(true);
  });

  it("memory.list returns array", async () => {
    const memory = await client.request("memory.list");
    expect(Array.isArray(memory)).toBe(true);
  });

  it("logs.list returns array", async () => {
    const logs = await client.request("logs.list", { limit: 10 });
    expect(Array.isArray(logs)).toBe(true);
  });

  it("system-logs.list returns array", async () => {
    const result = await client.request("system-logs.list", { limit: 10 });
    expect(Array.isArray(result)).toBe(true);
  });

  it("methods returns array of available methods", async () => {
    const methods = await client.request("methods");
    expect(Array.isArray(methods)).toBe(true);
    expect(methods).toContain("agents.list");
    expect(methods).toContain("agents.create");
    expect(methods).toContain("projects.list");
    expect(methods).toContain("heartbeat.trigger");
  });
});

// ─── REST API Fallback ───

describe("REST API", () => {
  let authToken: string;

  beforeAll(async () => {
    // Ensure setup and get a token
    await fetch(`${BASE_URL()}/api/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "testadmin", password: "testpassword123" }),
    });
    const loginRes = await fetch(`${BASE_URL()}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "testadmin", password: "testpassword123" }),
    });
    const loginData = await loginRes.json();
    authToken = loginData.token;
  });

  it("GET /api/agents requires auth", async () => {
    const res = await fetch(`${BASE_URL()}/api/agents`);
    expect(res.status).toBe(401);
  });

  it("GET /api/agents returns agents array with auth", async () => {
    const res = await fetch(`${BASE_URL()}/api/agents`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data)).toBe(true);
  });

  it("GET /api/status returns status object with auth", async () => {
    const res = await fetch(`${BASE_URL()}/api/status`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.agents).toBeDefined();
  });

  it("GET /api/logs returns logs array with auth", async () => {
    const res = await fetch(`${BASE_URL()}/api/logs`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data)).toBe(true);
  });

  it("POST /api/auth/logout succeeds", async () => {
    const res = await fetch(`${BASE_URL()}/api/auth/logout`, {
      method: "POST",
      headers: { Authorization: "Bearer fake-token" },
    });
    expect(res.status).toBe(200);
  });
});
