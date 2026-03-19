import { describe, it, expect } from "vitest";
import { MessageRouter } from "../../src/discord/router.js";
import type { DiscordConfig } from "../../src/config/schema.js";

function makeConfig(overrides?: Partial<DiscordConfig>): DiscordConfig {
  return {
    enabled: true,
    channelBindings: [],
    requireMention: true,
    allowedGuildIds: [],
    allowedUserIds: [],
    ...overrides,
  };
}

function mockMessage(overrides: {
  authorId?: string;
  authorBot?: boolean;
  channelId: string;
  guildId?: string | null;
  isDMBased?: boolean;
  isThread?: boolean;
  parentId?: string;
  mentionedUsers?: string[];
}) {
  const mentionedUsersMap = new Map(
    (overrides.mentionedUsers ?? []).map((id) => [id, { id }])
  );
  return {
    author: { id: overrides.authorId ?? "user-1", bot: overrides.authorBot ?? false },
    guild: overrides.guildId ? { id: overrides.guildId } : null,
    channel: {
      id: overrides.channelId,
      isDMBased: () => overrides.isDMBased ?? false,
      isThread: () => overrides.isThread ?? false,
      parentId: overrides.parentId,
    },
    mentions: { users: mentionedUsersMap },
  } as any;
}

describe("MessageRouter.resolveAgent", () => {
  it("routes DM to defaultAgentId", () => {
    const router = new MessageRouter(makeConfig({ defaultAgentId: "agent-dm" }));
    const msg = mockMessage({ isDMBased: true, channelId: "dm-1" });
    expect(router.resolveAgent(msg)).toBe("agent-dm");
  });

  it("returns null for DM with no default agent", () => {
    const router = new MessageRouter(makeConfig());
    const msg = mockMessage({ isDMBased: true, channelId: "dm-1" });
    expect(router.resolveAgent(msg)).toBeNull();
  });

  it("routes channel to bound agent", () => {
    const router = new MessageRouter(makeConfig({
      channelBindings: [{ channelId: "chan-1", agentId: "agent-frontend" }],
    }));
    const msg = mockMessage({ channelId: "chan-1", guildId: "guild-1" });
    expect(router.resolveAgent(msg)).toBe("agent-frontend");
  });

  it("returns null for unbound guild channel", () => {
    const router = new MessageRouter(makeConfig());
    const msg = mockMessage({ channelId: "chan-999", guildId: "guild-1" });
    expect(router.resolveAgent(msg)).toBeNull();
  });

  it("routes thread to parent channel's agent", () => {
    const router = new MessageRouter(makeConfig({
      channelBindings: [{ channelId: "chan-1", agentId: "agent-frontend" }],
    }));
    const msg = mockMessage({ isThread: true, channelId: "thread-1", parentId: "chan-1" });
    expect(router.resolveAgent(msg)).toBe("agent-frontend");
  });
});

describe("MessageRouter.isAllowed", () => {
  it("allows all when allowlists are empty", () => {
    const router = new MessageRouter(makeConfig());
    const msg = mockMessage({ channelId: "c", authorId: "u1", guildId: "g1" });
    expect(router.isAllowed(msg)).toBe(true);
  });

  it("blocks user not in allowedUserIds", () => {
    const router = new MessageRouter(makeConfig({ allowedUserIds: ["u1", "u2"] }));
    const msg = mockMessage({ channelId: "c", authorId: "u3", guildId: "g1" });
    expect(router.isAllowed(msg)).toBe(false);
  });

  it("allows user in allowedUserIds", () => {
    const router = new MessageRouter(makeConfig({ allowedUserIds: ["u1"] }));
    const msg = mockMessage({ channelId: "c", authorId: "u1" });
    expect(router.isAllowed(msg)).toBe(true);
  });

  it("blocks guild not in allowedGuildIds", () => {
    const router = new MessageRouter(makeConfig({ allowedGuildIds: ["g1"] }));
    const msg = mockMessage({ channelId: "c", authorId: "u1", guildId: "g2" });
    expect(router.isAllowed(msg)).toBe(false);
  });

  it("allows guild in allowedGuildIds", () => {
    const router = new MessageRouter(makeConfig({ allowedGuildIds: ["g1"] }));
    const msg = mockMessage({ channelId: "c", authorId: "u1", guildId: "g1" });
    expect(router.isAllowed(msg)).toBe(true);
  });
});

describe("MessageRouter.shouldProcess", () => {
  it("always processes DMs", () => {
    const router = new MessageRouter(makeConfig({ requireMention: true }));
    const msg = mockMessage({ isDMBased: true, channelId: "dm" });
    expect(router.shouldProcess(msg, "bot-1")).toBe(true);
  });

  it("requires mention in guild when requireMention is true", () => {
    const router = new MessageRouter(makeConfig({ requireMention: true }));
    const msg = mockMessage({ channelId: "c", guildId: "g", mentionedUsers: [] });
    expect(router.shouldProcess(msg, "bot-1")).toBe(false);
  });

  it("processes mention in guild when requireMention is true", () => {
    const router = new MessageRouter(makeConfig({ requireMention: true }));
    const msg = mockMessage({ channelId: "c", guildId: "g", mentionedUsers: ["bot-1"] });
    expect(router.shouldProcess(msg, "bot-1")).toBe(true);
  });

  it("processes all guild messages when requireMention is false", () => {
    const router = new MessageRouter(makeConfig({ requireMention: false }));
    const msg = mockMessage({ channelId: "c", guildId: "g", mentionedUsers: [] });
    expect(router.shouldProcess(msg, "bot-1")).toBe(true);
  });
});
