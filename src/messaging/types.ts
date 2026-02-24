export interface AgentMessage {
  id: string;
  from: string; // agentId
  to: string; // agentId
  type: "message" | "delegation" | "result" | "broadcast";
  content: string;
  metadata?: Record<string, unknown>;
  parentId?: string; // for threading / delegation results
  createdAt: number;
  readAt: number | null;
  status: "pending" | "read" | "processed";
}

export interface MessageEvent {
  type: "message:sent" | "message:received" | "message:processed";
  messageId: string;
  from: string;
  to: string;
  timestamp: number;
}
