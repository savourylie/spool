import { describe, expect, it } from "vitest";

import {
  MCP_TOKEN_PREFIX,
  describeMcpToken,
  extractBearerToken,
  generateMcpToken,
  hashMcpToken,
  isPlausibleMcpToken,
} from "@/lib/mcp/token";

describe("generateMcpToken", () => {
  it("creates a prefixed token with enough entropy", () => {
    const token = generateMcpToken();
    expect(token.startsWith(MCP_TOKEN_PREFIX)).toBe(true);
    expect(token).toMatch(/^spool_mcp_[A-Za-z0-9_-]{43}$/);
    expect(isPlausibleMcpToken(token)).toBe(true);
  });

  it("never repeats", () => {
    const tokens = new Set(Array.from({ length: 50 }, generateMcpToken));
    expect(tokens.size).toBe(50);
  });
});

describe("hashMcpToken", () => {
  it("is deterministic and hex", () => {
    const token = generateMcpToken();
    expect(hashMcpToken(token)).toBe(hashMcpToken(token));
    expect(hashMcpToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("differs for different tokens", () => {
    expect(hashMcpToken("spool_mcp_a")).not.toBe(hashMcpToken("spool_mcp_b"));
  });
});

describe("describeMcpToken", () => {
  it("shows the prefix and last four characters but not the middle", () => {
    const token = `${MCP_TOKEN_PREFIX}abcdefghijklmnopqrstuvwxyz0123456789`;
    const hint = describeMcpToken(token);
    expect(hint.startsWith(`${MCP_TOKEN_PREFIX}abcdef`)).toBe(true);
    expect(hint.endsWith("6789")).toBe(true);
    expect(hint).not.toContain("ghijklmnop");
  });
});

describe("isPlausibleMcpToken", () => {
  it("rejects other schemes and short bodies", () => {
    expect(isPlausibleMcpToken("sk-123")).toBe(false);
    expect(isPlausibleMcpToken("spool_mcp_short")).toBe(false);
    expect(isPlausibleMcpToken(`${MCP_TOKEN_PREFIX}${"a".repeat(43)}`)).toBe(true);
  });
});

describe("extractBearerToken", () => {
  it("reads the token regardless of scheme casing", () => {
    expect(extractBearerToken("Bearer abc123")).toBe("abc123");
    expect(extractBearerToken("bearer   abc123  ")).toBe("abc123");
    expect(extractBearerToken("BEARER\tabc123")).toBe("abc123");
  });

  it("returns null for anything else", () => {
    expect(extractBearerToken(null)).toBeNull();
    expect(extractBearerToken("")).toBeNull();
    expect(extractBearerToken("Basic abc123")).toBeNull();
    expect(extractBearerToken("Bearer")).toBeNull();
  });
});
