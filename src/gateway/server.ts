import { createServer, type Server as HttpServer } from "node:http";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import express, { type Request, type Response } from "express";
import { WebSocketServer, WebSocket } from "ws";
import { nanoid } from "nanoid";
import { AgentManager } from "../agents/manager.js";
import { HeartbeatRunner } from "../heartbeat/runner.js";
import { MessageStore } from "../messaging/store.js";
import { SharedMemory } from "../memory/shared-store.js";
import { ProjectManager } from "../projects/manager.js";
import { RemoteSessionManager } from "../remote-sessions/manager.js";
import { closeDb } from "../storage/db.js";
import { handleLinearWebhook } from "../webhooks/linear.js";
import {
  parseFrame,
  makeResponse,
  makeError,
  makeEvent,
  ErrorCodes,
  type GatewayRequest,
  type GatewayEvent,
} from "./protocol.js";
import { getHandler, setDiscordBotGetter } from "./handlers.js";
import type { GatewayConfig, AppConfig } from "../config/schema.js";
import { syslog } from "./system-log.js";
import { isSetupDone, createUser, login, validateSession, logout, stopSessionCleanup } from "./auth.js";

interface ConnectedClient {
  id: string;
  ws: WebSocket;
  authenticated: boolean;
  connectedAt: number;
  lastPong: number;
}

const PING_INTERVAL_MS = 30_000;
const PONG_TIMEOUT_MS = 10_000;

export class GatewayServer {
  private app: ReturnType<typeof express>;
  private httpServer: HttpServer;
  private wss: WebSocketServer;
  private clients = new Map<string, ConnectedClient>();
  private eventSeq = 0;
  private config: GatewayConfig;
  private appConfig: AppConfig | null = null;
  private discordBot: import("../discord/bot.js").DiscordBot | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(config: GatewayConfig) {
    this.config = config;
    this.app = express();
    this.httpServer = createServer(this.app);
    this.wss = new WebSocketServer({ server: this.httpServer });
    this.wss.on("error", (err) => {
      syslog.error("websocket", "WebSocketServer error", err.message);
    });

    this.setupHttp();
    this.setupWebSocket();
    this.setupEventForwarding();
  }

  private setupHttp(): void {
    this.app.use(express.json({
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf;
      },
    }));

    // Auth endpoints
    this.app.get("/api/auth/status", (_req: Request, res: Response) => {
      res.json({ needsSetup: !isSetupDone() });
    });

    this.app.post("/api/auth/setup", async (req: Request, res: Response) => {
      const { username, password } = req.body as { username?: string; password?: string };
      if (!username?.trim() || !password) {
        res.status(400).json({ error: "username and password required" });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: "password must be at least 8 characters" });
        return;
      }
      if (isSetupDone()) {
        res.status(409).json({ error: "Account already exists" });
        return;
      }
      await createUser(username.trim(), password);
      const token = await login(username.trim(), password);
      if (!token) {
        res.status(500).json({ error: "Account created but login failed" });
        return;
      }
      res.json({ ok: true, token });
    });

    this.app.post("/api/auth/login", async (req: Request, res: Response) => {
      const { username, password } = req.body as { username?: string; password?: string };
      if (!username || !password) {
        res.status(400).json({ error: "username and password required" });
        return;
      }
      const token = await login(username, password);
      if (!token) {
        syslog.warn("auth", `Login failed: ${username}`);
        res.status(401).json({ error: "Invalid credentials" });
        return;
      }
      res.json({ ok: true, token });
    });

    this.app.post("/api/auth/logout", (req: Request, res: Response) => {
      const token = (req.headers.authorization ?? "").replace("Bearer ", "");
      if (token) logout(token);
      res.json({ ok: true });
    });

    // Health endpoint
    this.app.get("/health", (_req: Request, res: Response) => {
      const mgr = AgentManager.getInstance();
      res.json({
        status: "ok",
        uptime: process.uptime(),
        agents: mgr.getAllAgents().length,
        clients: this.clients.size,
      });
    });

    // Auth middleware for REST API
    const requireAuth = (req: Request, res: Response, next: () => void) => {
      const token = (req.headers.authorization ?? "").replace("Bearer ", "");
      if (!token || !validateSession(token)) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      next();
    };

    // REST API for agents (fallback for non-WS clients)
    this.app.get("/api/agents", requireAuth, (_req: Request, res: Response) => {
      const agents = AgentManager.getInstance().getAllAgents();
      res.json(agents.map((a) => ({
        id: a.config.id,
        name: a.config.name,
        model: a.config.model,
        status: a.status,
        lastHeartbeat: a.lastHeartbeat,
        lastActivity: a.lastActivity,
        runCount: a.runCount,
        heartbeatCount: a.heartbeatCount,
      })));
    });

    this.app.get("/api/status", requireAuth, (_req: Request, res: Response) => {
      const handler = getHandler("status");
      if (handler) {
        const result = handler({ type: "req", id: "http", method: "status" });
        Promise.resolve(result).then((data) => res.json(data));
      } else {
        res.status(500).json({ error: "Handler not found" });
      }
    });

    this.app.get("/api/logs", requireAuth, (req: Request, res: Response) => {
      const agentId = req.query.agentId as string | undefined;
      const limit = parseInt(req.query.limit as string) || 50;
      const logs = AgentManager.getInstance().getLogs(agentId, limit);
      res.json(logs);
    });

    // Linear webhook endpoint
    this.app.post("/api/webhooks/linear", handleLinearWebhook);

    // Serve UI static files
    // Bundled layout: dist/cli.js → ../ui/dist
    // Dev layout:     src/gateway/server.ts → ../../ui/dist
    const baseDir = dirname(fileURLToPath(import.meta.url));
    const bundledPath = join(baseDir, "..", "ui", "dist");
    const devPath = join(baseDir, "..", "..", "ui", "dist");
    const uiDistPath = existsSync(bundledPath) ? bundledPath : devPath;
    if (existsSync(uiDistPath)) {
      this.app.use("/", express.static(uiDistPath));
      // SPA fallback
      this.app.get("/{*path}", (_req: Request, res: Response) => {
        const indexPath = join(uiDistPath, "index.html");
        if (existsSync(indexPath)) {
          res.sendFile(indexPath);
        } else {
          res.status(404).send("UI not built. Run: bun run build:ui");
        }
      });
    } else {
      this.app.get("/", (_req: Request, res: Response) => {
        res.send(
          `<html><body style="font-family:monospace;padding:2em;">
           <h1>Claude Pulse Gateway</h1>
           <p>UI not built yet. Run: <code>bun run build:ui</code></p>
           <p><a href="/health">/health</a> | <a href="/api/status">/api/status</a> | <a href="/api/agents">/api/agents</a></p>
           </body></html>`
        );
      });
    }
  }

  private setupWebSocket(): void {
    this.wss.on("connection", (ws) => {
      const clientId = nanoid(8);
      const now = Date.now();
      const client: ConnectedClient = {
        id: clientId,
        ws,
        authenticated: false,
        connectedAt: now,
        lastPong: now,
      };

      this.clients.set(clientId, client);
      syslog.info("ws", `Client connected: ${clientId}`, `total: ${this.clients.size}`);

      // Send challenge
      this.sendToClient(client, makeEvent("connect.challenge", { clientId }));

      ws.on("pong", () => {
        client.lastPong = Date.now();
      });

      ws.on("message", async (data) => {
        const raw = data.toString();
        const frame = parseFrame(raw);
        if (!frame || frame.type !== "req") return;

        const req = frame as GatewayRequest;

        // Handle auth
        if (req.method === "connect") {
          const params = req.params as { sessionToken?: string } | undefined;
          if (!params?.sessionToken || !validateSession(params.sessionToken)) {
            syslog.warn("auth", `Auth failed for client ${clientId}`, "Invalid or missing session token");
            this.sendToClient(client, makeError(req.id, ErrorCodes.UNAUTHORIZED, "Invalid session"));
            ws.close();
            return;
          }
          client.authenticated = true;
          syslog.info("auth", `Client authenticated: ${clientId}`);
          this.sendToClient(client, makeResponse(req.id, { status: "hello-ok", clientId }));
          return;
        }

        // Require auth for all other methods
        if (!client.authenticated) {
          syslog.warn("auth", `Unauthenticated request from ${clientId}`, req.method);
          this.sendToClient(client, makeError(req.id, ErrorCodes.UNAUTHORIZED, "Not authenticated"));
          return;
        }

        // Route to handler
        const handler = getHandler(req.method);
        if (!handler) {
          syslog.warn("handler", `Unknown method: ${req.method}`, `client: ${clientId}`);
          this.sendToClient(client, makeError(req.id, ErrorCodes.NOT_FOUND, `Unknown method: ${req.method}`));
          return;
        }

        try {
          const result = await handler(req);
          this.sendToClient(client, makeResponse(req.id, result));
        } catch (err: unknown) {
          if (err && typeof err === "object" && "code" in err && "message" in err) {
            const e = err as { code: number; message: string };
            syslog.error("handler", `Handler error: ${req.method}`, e.message);
            this.sendToClient(client, makeError(req.id, e.code, e.message));
          } else {
            const message = err instanceof Error ? err.message : String(err);
            syslog.error("handler", `Handler exception: ${req.method}`, message);
            this.sendToClient(client, makeError(req.id, ErrorCodes.INTERNAL, message));
          }
        }
      });

      ws.on("close", (code, reason) => {
        this.clients.delete(clientId);
        syslog.info("ws", `Client disconnected: ${clientId}`, `code: ${code}, reason: ${reason?.toString() || "none"}, total: ${this.clients.size}`);
      });

      ws.on("error", (err) => {
        syslog.error("ws", `Client error: ${clientId}`, err.message);
        this.clients.delete(clientId);
      });
    });

    // Ping all clients periodically to keep connections alive
    this.pingTimer = setInterval(() => {
      const now = Date.now();
      for (const [id, client] of this.clients) {
        if (now - client.lastPong > PING_INTERVAL_MS + PONG_TIMEOUT_MS) {
          syslog.warn("ws", `Client ${id} pong timeout, terminating`, `last pong: ${now - client.lastPong}ms ago`);
          client.ws.terminate();
          this.clients.delete(id);
          continue;
        }
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }, PING_INTERVAL_MS);
  }

  private setupEventForwarding(): void {
    const mgr = AgentManager.getInstance();
    const hb = HeartbeatRunner.getInstance();
    const msgStore = MessageStore.getInstance();
    const sharedMem = SharedMemory.getInstance();
    const projectMgr = ProjectManager.getInstance();

    mgr.on("agent-event", (event) => {
      syslog.debug("event", `agent: ${event.type}`, event.agentId);
      this.broadcast(makeEvent("agent", event));
    });

    hb.on("heartbeat-event", (event) => {
      syslog.debug("event", `heartbeat: ${event.type}`, event.agentId);
      this.broadcast(makeEvent("heartbeat", event));
    });

    msgStore.on("message-event", (event) => {
      syslog.debug("event", `message: ${event.type}`);
      this.broadcast(makeEvent("message", event));
    });

    sharedMem.on("memory-event", (event) => {
      syslog.debug("event", `memory: ${event.type}`);
      this.broadcast(makeEvent("memory", event));
    });

    projectMgr.on("project-event", (event) => {
      syslog.debug("event", `project: ${event.type}`);
      this.broadcast(makeEvent("project", event));
    });

    const sessionMgr = RemoteSessionManager.getInstance();

    sessionMgr.on("session-event", (event) => {
      syslog.debug("event", `remote-session: ${event.type}`);
      this.broadcast(makeEvent("remote-session", event));
    });
  }

  private broadcast(event: GatewayEvent): void {
    event.seq = ++this.eventSeq;
    const data = JSON.stringify(event);
    for (const client of this.clients.values()) {
      if (client.authenticated && client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(data);
      }
    }
  }

  private sendToClient(client: ConnectedClient, frame: unknown): void {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(JSON.stringify(frame));
    }
  }

  setAppConfig(config: AppConfig): void {
    this.appConfig = config;
  }

  async startDiscord(): Promise<void> {
    if (!this.appConfig?.discord?.enabled) return;
    try {
      const { DiscordBot } = await import("../discord/bot.js");
      this.discordBot = new DiscordBot(this.appConfig.discord);
      setDiscordBotGetter(() => this.discordBot);
      this.discordBot.on("discord-event", (event) => {
        syslog.debug("event", `discord: ${event.type}`);
        this.broadcast(makeEvent("discord", event));
      });
      await this.discordBot.start();
      console.log("[gateway] Discord bot connected");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      syslog.error("discord", "Failed to start Discord bot", msg);
      console.error("[gateway] Discord bot failed to start:", msg);
    }
  }

  getDiscordBot(): import("../discord/bot.js").DiscordBot | null {
    return this.discordBot;
  }

  async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.httpServer.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE") {
          syslog.error("server", `Port ${this.config.port} already in use`);
          console.error(`[gateway] Port ${this.config.port} already in use. Stop existing server or use --port <port>`);
        } else {
          syslog.error("server", `Server error: ${err.message}`);
          console.error(`[gateway] Server error:`, err.message);
        }
        reject(err);
      });
      this.httpServer.listen(this.config.port, this.config.host, () => {
        syslog.info("server", `Gateway started on ${this.config.host}:${this.config.port}`);
        console.log(`[gateway] Server running at http://${this.config.host}:${this.config.port}`);
        console.log(`[gateway] WebSocket at ws://${this.config.host}:${this.config.port}`);
        console.log(`[gateway] Linear webhook at POST /api/webhooks/linear`);
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    syslog.info("server", "Gateway shutting down");

    if (this.discordBot) {
      await this.discordBot.stop();
      this.discordBot = null;
    }

    stopSessionCleanup();

    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }

    const hb = HeartbeatRunner.getInstance();
    hb.stop();

    const sessionMgr = RemoteSessionManager.getInstance();
    sessionMgr.stop();

    const supervisor = (await import("../process/supervisor.js")).ProcessSupervisor.getInstance();
    await supervisor.killAll();

    for (const client of this.clients.values()) {
      client.ws.close();
    }

    return new Promise((resolve) => {
      this.wss.close(() => {
        this.httpServer.close(() => {
          closeDb();
          syslog.info("server", "Gateway stopped");
          console.log("[gateway] Server stopped");
          resolve();
        });
      });
    });
  }
}
