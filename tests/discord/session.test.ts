import { describe, it, expect } from "vitest";
import { getSessionKey } from "../../src/discord/session.js";

// Minimal mock of Discord.js Message for testing
function mockMessage(overrides: {
  isDMBased?: boolean;
  isThread?: boolean;
  channelId: string;
  authorId?: string;
  parentId?: string;
}) {
  return {
    author: { id: overrides.authorId ?? "user-1" },
    channel: {
      id: overrides.channelId,
      isDMBased: () => overrides.isDMBased ?? false,
      isThread: () => overrides.isThread ?? false,
      parentId: overrides.parentId,
    },
  } as any;
}

describe("getSessionKey", () => {
  it("returns dm key for DM channels", () => {
    const msg = mockMessage({ isDMBased: true, channelId: "dm-chan-1", authorId: "user-42" });
    expect(getSessionKey(msg)).toBe("discord-dm-user-42");
  });

  it("returns channel key for guild channels", () => {
    const msg = mockMessage({ channelId: "chan-99" });
    expect(getSessionKey(msg)).toBe("discord-channel-chan-99");
  });

  it("returns thread key for thread channels", () => {
    const msg = mockMessage({ isThread: true, channelId: "thread-5", parentId: "chan-99" });
    expect(getSessionKey(msg)).toBe("discord-thread-thread-5");
  });

  it("uses hyphens not colons for filesystem safety", () => {
    const msg = mockMessage({ channelId: "123456789" });
    const key = getSessionKey(msg);
    expect(key).not.toContain(":");
    expect(key).toContain("-");
  });
});
