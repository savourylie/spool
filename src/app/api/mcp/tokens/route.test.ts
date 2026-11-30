import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const state = {
    inserted: [] as Record<string, unknown>[],
    updated: [] as Record<string, unknown>[],
    activeCount: 0,
    listRows: [
      {
        id: "token-1",
        name: "MausBot",
        token_prefix: "spool_mcp_abc123…wxyz",
        created_at: "2026-11-20T00:00:00Z",
        last_used_at: null,
      },
    ],
    getSession: vi.fn(),
  };

  function client() {
    let headMode = false;
    const chain: Record<string, unknown> = {
      select: (_columns: string, options?: { head?: boolean }) => {
        headMode = Boolean(options?.head);
        return chain;
      },
      insert: (payload: Record<string, unknown>) => {
        state.inserted.push(payload);
        return chain;
      },
      update: (payload: Record<string, unknown>) => {
        state.updated.push(payload);
        return chain;
      },
      eq: () => chain,
      is: () =>
        headMode
          ? Promise.resolve({ count: state.activeCount, error: null })
          : chain,
      order: () => Promise.resolve({ data: state.listRows, error: null }),
      single: () =>
        Promise.resolve({
          data: {
            id: "token-new",
            name: "MausBot",
            token_prefix: "spool_mcp_abc123…wxyz",
            created_at: "2026-11-20T00:00:00Z",
            last_used_at: null,
          },
          error: null,
        }),
      maybeSingle: () => Promise.resolve({ data: { id: "token-1" }, error: null }),
    };
    return { from: () => chain };
  }

  return { state, client };
});

vi.mock("@/lib/session", () => ({ getSession: mocks.state.getSession }));
vi.mock("@/lib/supabase/server", () => ({
  createAdminClient: () => mocks.client(),
}));

import { GET, POST } from "./route";
import { DELETE } from "./[tokenId]/route";

function request(method: string, body?: unknown) {
  return new NextRequest("http://localhost/api/mcp/tokens", {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

function params(tokenId = "token-1") {
  return { params: Promise.resolve({ tokenId }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.getSession.mockReturnValue("user-uuid");
  mocks.state.inserted.length = 0;
  mocks.state.updated.length = 0;
  mocks.state.activeCount = 0;
});

describe("POST /api/mcp/tokens", () => {
  it("returns the plaintext once and stores only a hash", async () => {
    const response = await POST(request("POST", { name: "  MausBot  " }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.token).toMatch(/^spool_mcp_[A-Za-z0-9_-]{43}$/);
    expect(body.name).toBe("MausBot");

    const stored = mocks.state.inserted[0];
    expect(stored.user_id).toBe("user-uuid");
    expect(stored.name).toBe("MausBot");
    expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.token_hash).not.toBe(body.token);
    expect(String(stored.token_prefix)).not.toBe(body.token);
  });

  it("defaults a missing name", async () => {
    const response = await POST(request("POST", {}));
    expect(response.status).toBe(201);
    expect(mocks.state.inserted[0].name).toBe("MCP client");
  });

  it("caps active tokens", async () => {
    mocks.state.activeCount = 20;
    const response = await POST(request("POST", { name: "one too many" }));

    expect(response.status).toBe(400);
    expect(mocks.state.inserted).toHaveLength(0);
  });

  it("requires a session", async () => {
    mocks.state.getSession.mockReturnValue(null);
    const response = await POST(request("POST", { name: "MausBot" }));
    expect(response.status).toBe(401);
  });
});

describe("GET /api/mcp/tokens", () => {
  it("never returns token material", async () => {
    const response = await GET(request("GET"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.tokens).toEqual([
      {
        id: "token-1",
        name: "MausBot",
        tokenPrefix: "spool_mcp_abc123…wxyz",
        createdAt: "2026-11-20T00:00:00Z",
        lastUsedAt: null,
      },
    ]);
    expect(JSON.stringify(body)).not.toContain("token_hash");
    expect(JSON.stringify(body)).not.toContain("spool_mcp_abc123…wxyz-spoof");
  });

  it("requires a session", async () => {
    mocks.state.getSession.mockReturnValue(null);
    expect((await GET(request("GET"))).status).toBe(401);
  });
});

describe("DELETE /api/mcp/tokens/[tokenId]", () => {
  it("revokes instead of deleting the row", async () => {
    const response = await DELETE(request("DELETE"), params());

    expect(response.status).toBe(200);
    expect(mocks.state.updated).toHaveLength(1);
    expect(typeof mocks.state.updated[0].revoked_at).toBe("string");
  });

  it("requires a session", async () => {
    mocks.state.getSession.mockReturnValue(null);
    expect((await DELETE(request("DELETE"), params())).status).toBe(401);
  });
});
