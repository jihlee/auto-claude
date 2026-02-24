// JSON-RPC style WebSocket protocol (inspired by OpenClaw)

export interface GatewayRequest {
  type: "req";
  id: string;
  method: string;
  params?: unknown;
}

export interface GatewayResponse {
  type: "res";
  id: string;
  ok: boolean;
  payload?: unknown;
  error?: { code: number; message: string };
}

export interface GatewayEvent {
  type: "event";
  event: string;
  payload?: unknown;
  seq?: number;
  timestamp: number;
}

export type GatewayFrame = GatewayRequest | GatewayResponse | GatewayEvent;

export function makeResponse(id: string, payload: unknown): GatewayResponse {
  return { type: "res", id, ok: true, payload };
}

export function makeError(id: string, code: number, message: string): GatewayResponse {
  return { type: "res", id, ok: false, error: { code, message } };
}

export function makeEvent(event: string, payload?: unknown): GatewayEvent {
  return { type: "event", event, payload, timestamp: Date.now() };
}

export function parseFrame(data: string): GatewayFrame | null {
  try {
    const parsed = JSON.parse(data);
    if (parsed.type === "req" || parsed.type === "res" || parsed.type === "event") {
      return parsed as GatewayFrame;
    }
    return null;
  } catch {
    return null;
  }
}

// Error codes
export const ErrorCodes = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INTERNAL: 500,
} as const;
