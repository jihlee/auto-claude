import { EventEmitter } from "node:events";
import { nanoid } from "nanoid";
import type { AgentMessage, MessageEvent } from "./types.js";

const MAX_MESSAGES = 1000;

export class MessageStore extends EventEmitter {
  private messages: AgentMessage[] = [];
  private static instance: MessageStore | null = null;

  static getInstance(): MessageStore {
    if (!MessageStore.instance) {
      MessageStore.instance = new MessageStore();
    }
    return MessageStore.instance;
  }

  send(
    from: string,
    to: string,
    content: string,
    type: AgentMessage["type"] = "message",
    metadata?: Record<string, unknown>,
    parentId?: string
  ): AgentMessage {
    const msg: AgentMessage = {
      id: nanoid(10),
      from,
      to,
      type,
      content,
      metadata,
      parentId,
      createdAt: Date.now(),
      readAt: null,
      status: "pending",
    };

    this.messages.push(msg);
    this.trimOld();

    this.emitEvent({
      type: "message:sent",
      messageId: msg.id,
      from,
      to,
      timestamp: Date.now(),
    });

    return msg;
  }

  broadcast(from: string, content: string, excludeSelf = true): AgentMessage[] {
    // Get all unique agent IDs from existing messages or let caller handle
    // This is a simplified broadcast - caller should iterate agents
    const msg: AgentMessage = {
      id: nanoid(10),
      from,
      to: "*",
      type: "broadcast",
      content,
      createdAt: Date.now(),
      readAt: null,
      status: "pending",
    };

    this.messages.push(msg);
    this.trimOld();
    return [msg];
  }

  getInbox(agentId: string, unreadOnly = false): AgentMessage[] {
    return this.messages.filter((m) => {
      const isRecipient = m.to === agentId || m.to === "*";
      const isSelf = m.from === agentId;
      if (isSelf && m.to === "*") return false; // Don't show own broadcasts
      if (unreadOnly && m.status !== "pending") return false;
      return isRecipient;
    });
  }

  getOutbox(agentId: string): AgentMessage[] {
    return this.messages.filter((m) => m.from === agentId);
  }

  getThread(parentId: string): AgentMessage[] {
    return this.messages.filter(
      (m) => m.id === parentId || m.parentId === parentId
    );
  }

  markRead(messageId: string): void {
    const msg = this.messages.find((m) => m.id === messageId);
    if (msg && msg.status === "pending") {
      msg.status = "read";
      msg.readAt = Date.now();
    }
  }

  markProcessed(messageId: string): void {
    const msg = this.messages.find((m) => m.id === messageId);
    if (msg) {
      msg.status = "processed";
      msg.readAt = msg.readAt ?? Date.now();
    }
  }

  getById(messageId: string): AgentMessage | null {
    return this.messages.find((m) => m.id === messageId) ?? null;
  }

  getAll(limit = 100): AgentMessage[] {
    return this.messages.slice(-limit);
  }

  getPendingDelegations(agentId: string): AgentMessage[] {
    return this.messages.filter(
      (m) => m.to === agentId && m.type === "delegation" && m.status === "pending"
    );
  }

  getDelegationResults(delegationId: string): AgentMessage[] {
    return this.messages.filter(
      (m) => m.parentId === delegationId && m.type === "result"
    );
  }

  private trimOld(): void {
    if (this.messages.length > MAX_MESSAGES) {
      this.messages = this.messages.slice(-MAX_MESSAGES);
    }
  }

  private emitEvent(event: MessageEvent): void {
    this.emit("message-event", event);
  }
}
