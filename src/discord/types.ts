export interface DiscordBotEvent {
  type:
    | "discord:connected"
    | "discord:disconnected"
    | "discord:message:received"
    | "discord:message:sent"
    | "discord:error";
  timestamp: number;
  data: Record<string, unknown>;
}
