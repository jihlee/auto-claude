type FrameHandler = (frame: any) => void;

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30000;

export class GatewayClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, PendingRequest>();
  private eventHandlers = new Map<string, Set<FrameHandler>>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private msgId = 0;
  private _connected = false;
  private _clientId: string | null = null;
  private wsUrl: string | null = null;
  private authToken: string | null = null;
  private tokenFetched = false;

  get connected(): boolean {
    return this._connected;
  }

  async connect(url?: string): Promise<void> {
    this.wsUrl = url ?? this.wsUrl ?? `ws://${window.location.hostname}:${window.location.port || "18888"}`;

    // Fetch auth token from server on first connect
    if (!this.tokenFetched) {
      try {
        const resp = await fetch("/api/auth/token");
        if (resp.ok) {
          const data = await resp.json();
          this.authToken = data.token ?? null;
        }
      } catch {
        // If token fetch fails, try connecting without token
      }
      this.tokenFetched = true;
    }

    try {
      this.ws = new WebSocket(this.wsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws.onopen = () => {
      console.log("[ws] Socket opened");
    };

    this.ws.onmessage = (ev) => {
      try {
        const frame = JSON.parse(ev.data);
        this.handleFrame(frame);
      } catch {
        // Ignore parse errors
      }
    };

    this.ws.onclose = (ev) => {
      const wasConnected = this._connected;
      this._connected = false;
      console.log(`[ws] Disconnected (code: ${ev.code}, wasAuth: ${wasConnected})`);
      this.rejectAllPending();
      this.emitLocal("connection", { connected: false });
      this.scheduleReconnect();
    };

    this.ws.onerror = () => {
      // Error handled by onclose
    };
  }

  disconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this._connected = false;
    this.rejectAllPending();
    this.ws?.close();
    this.ws = null;
  }

  async request(method: string, params?: unknown): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error("Not connected"));
        return;
      }

      const id = String(++this.msgId);
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Request timeout: ${method}`));
      }, 30000);

      this.pending.set(id, { resolve, reject, timer });

      this.ws.send(
        JSON.stringify({ type: "req", id, method, params })
      );
    });
  }

  on(event: string, handler: FrameHandler): () => void {
    if (!this.eventHandlers.has(event)) {
      this.eventHandlers.set(event, new Set());
    }
    this.eventHandlers.get(event)!.add(handler);
    return () => {
      this.eventHandlers.get(event)?.delete(handler);
    };
  }

  private handleFrame(frame: any): void {
    if (frame.type === "event") {
      // Handle connection challenge
      if (frame.event === "connect.challenge") {
        this._clientId = frame.payload?.clientId;
        const params: Record<string, string> = {};
        if (this.authToken) {
          params.token = this.authToken;
        }
        this.ws?.send(
          JSON.stringify({ type: "req", id: "auth", method: "connect", params })
        );
        return;
      }

      // Emit to listeners
      const handlers = this.eventHandlers.get(frame.event);
      if (handlers) {
        for (const h of handlers) h(frame.payload);
      }
      // Also emit to wildcard
      const allHandlers = this.eventHandlers.get("*");
      if (allHandlers) {
        for (const h of allHandlers) h(frame);
      }
    } else if (frame.type === "res") {
      if (frame.id === "auth") {
        // Auth response
        if (frame.ok) {
          this._connected = true;
          this.reconnectAttempt = 0;
          console.log("[ws] Authenticated");
          this.emitLocal("connection", { connected: true });
        } else {
          console.error("[ws] Auth failed:", frame.error?.message);
        }
        return;
      }

      const pending = this.pending.get(frame.id);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(frame.id);
        if (frame.ok) {
          pending.resolve(frame.payload);
        } else {
          pending.reject(new Error(frame.error?.message ?? "Request failed"));
        }
      }
    }
  }

  private emitLocal(event: string, data: any): void {
    const handlers = this.eventHandlers.get(event);
    if (handlers) {
      for (const h of handlers) h(data);
    }
  }

  private rejectAllPending(): void {
    for (const [id, req] of this.pending) {
      clearTimeout(req.timer);
      req.reject(new Error("Connection closed"));
    }
    this.pending.clear();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const delay = Math.min(
      RECONNECT_BASE_MS * Math.pow(2, this.reconnectAttempt),
      RECONNECT_MAX_MS
    );
    this.reconnectAttempt++;
    console.log(`[ws] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempt})`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}

export const gateway = new GatewayClient();
