type FrameHandler = (frame: any) => void;

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class GatewayClient {
  private ws: WebSocket | null = null;
  private pending = new Map<string, PendingRequest>();
  private eventHandlers = new Map<string, Set<FrameHandler>>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private msgId = 0;
  private _connected = false;
  private _clientId: string | null = null;

  get connected(): boolean {
    return this._connected;
  }

  connect(url?: string): void {
    const wsUrl = url ?? `ws://${window.location.hostname}:${window.location.port || "18888"}`;

    try {
      this.ws = new WebSocket(wsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws.onopen = () => {
      console.log("[ws] Connected");
    };

    this.ws.onmessage = (ev) => {
      try {
        const frame = JSON.parse(ev.data);
        this.handleFrame(frame);
      } catch {
        // Ignore parse errors
      }
    };

    this.ws.onclose = () => {
      console.log("[ws] Disconnected");
      this._connected = false;
      this.emitLocal("connection", { connected: false });
      this.scheduleReconnect();
    };

    this.ws.onerror = () => {
      // Error handled by onclose
    };
  }

  disconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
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
        // Auto-connect (no auth for now)
        this.ws?.send(
          JSON.stringify({ type: "req", id: "auth", method: "connect", params: {} })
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
          console.log("[ws] Authenticated");
          this.emitLocal("connection", { connected: true });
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

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      console.log("[ws] Reconnecting...");
      this.connect();
    }, 3000);
  }
}

export const gateway = new GatewayClient();
