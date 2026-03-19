import { describe, it, expect } from "vitest";
import { formatResponse, stripMention } from "../../src/discord/formatter.js";

describe("formatResponse", () => {
  it("returns single chunk for short text", () => {
    const result = formatResponse("Hello world");
    expect(result).toEqual(["Hello world"]);
  });

  it("returns single chunk for exactly 2000 chars", () => {
    const text = "a".repeat(2000);
    const result = formatResponse(text);
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(text);
  });

  it("chunks text over 2000 chars", () => {
    const text = "a".repeat(4500);
    const result = formatResponse(text);
    expect(result.length).toBeGreaterThan(1);
    for (const chunk of result) {
      expect(chunk.length).toBeLessThanOrEqual(2000 + 4); // +4 for potential closing ```\n
    }
    // All content preserved
    expect(result.join("").replace(/```\n```\n/g, "")).toBe(text);
  });

  it("prefers splitting at newlines", () => {
    const line = "x".repeat(1500);
    const text = `${line}\n${"y".repeat(1500)}`;
    const result = formatResponse(text);
    expect(result.length).toBe(2);
    expect(result[0]).toBe(line + "\n");
  });

  it("preserves code blocks across chunks", () => {
    const code = "x".repeat(1800);
    const text = "```typescript\n" + code + "\n```\nAfter code " + "z".repeat(500);
    const result = formatResponse(text);
    // Each chunk should have balanced code fences
    for (const chunk of result) {
      const fences = (chunk.match(/```/g) || []).length;
      expect(fences % 2).toBe(0);
    }
  });

  it("handles empty text", () => {
    const result = formatResponse("");
    expect(result).toEqual([""]);
  });
});

describe("stripMention", () => {
  it("removes bot mention from content", () => {
    expect(stripMention("<@123456> hello", "123456")).toBe("hello");
  });

  it("removes nickname-style mention", () => {
    expect(stripMention("<@!123456> hello", "123456")).toBe("hello");
  });

  it("removes multiple mentions", () => {
    expect(stripMention("<@123> hi <@123> there", "123")).toBe("hi  there");
  });

  it("preserves content without mentions", () => {
    expect(stripMention("hello world", "123")).toBe("hello world");
  });

  it("trims whitespace after stripping", () => {
    expect(stripMention("  <@123>  hello  ", "123")).toBe("hello");
  });
});
