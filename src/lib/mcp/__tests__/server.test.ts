import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createSpoolMcpServer } from "@/lib/mcp/server";
import type { McpDataAccess } from "@/lib/mcp/queries";
import type {
  BrandVoice,
  GrowthSeries,
  Overview,
  PostDetail,
  PostListResult,
} from "@/lib/mcp/types";

const PRINCIPAL = { userId: "user-1", username: "calvin" };

function listResult(): PostListResult {
  return {
    posts: [
      {
        id: "post-1",
        threadsMediaId: "media-1",
        mediaType: "TEXT",
        text: "A post about AI",
        permalink: "https://threads.net/p/1",
        publishedAt: "2026-10-01T00:00:00Z",
        topicTag: "ai",
        isQuotePost: false,
        link: null,
        metrics: {
          views: 100,
          likes: 5,
          replies: 1,
          reposts: 1,
          quotes: 0,
          shares: 0,
          interactions: 7,
        },
        engagementRatePercent: 7,
      },
    ],
    pagination: { total: 1, limit: 20, offset: 0, hasMore: false },
  };
}

function overview(): Overview {
  return {
    account: { username: "calvin" },
    range: { since: null, until: null },
    totals: { posts: 1, views: 100, interactions: 7, engagementRatePercent: 7 },
    cadence: { firstPostAt: null, lastPostAt: null, postsPerWeek: null },
    mediaBreakdown: [],
    topPosts: [],
  };
}

function detail(): PostDetail {
  return {
    ...listResult().posts[0],
    media: null,
    quotedPostId: null,
    metricHistory: [],
    replies: { total: 0, items: [] },
  };
}

function fakeData(overrides: Partial<McpDataAccess> = {}): McpDataAccess {
  return {
    listPosts: vi.fn(async () => listResult()),
    getPost: vi.fn(async () => detail()),
    getOverview: vi.fn(async () => overview()),
    getGrowth: vi.fn(
      async (): Promise<GrowthSeries> => ({
        since: null,
        until: null,
        points: [],
        followers: { first: null, last: null, change: null },
        viewsRecorded: 0,
      }),
    ),
    getBrandVoice: vi.fn(async (): Promise<BrandVoice | null> => null),
    ...overrides,
  };
}

const clients: Client[] = [];

async function connect(data: McpDataAccess) {
  const server = createSpoolMcpServer(PRINCIPAL, data);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(clientTransport);
  clients.push(client);
  return { client, server };
}

function readJson(result: unknown) {
  const content = (result as { content?: { type: string; text?: string }[] })
    .content;
  expect(content?.[0]?.type).toBe("text");
  return JSON.parse(content?.[0]?.text ?? "null");
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

describe("Spool MCP server", () => {
  it("exposes the six read-only tools", async () => {
    const { client } = await connect(fakeData());
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "spool_get_brand_voice",
      "spool_get_growth",
      "spool_get_overview",
      "spool_get_post",
      "spool_list_posts",
      "spool_search_posts",
    ]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.description?.length ?? 0).toBeGreaterThan(40);
    }
  });

  it("lists posts and forwards filters", async () => {
    const data = fakeData();
    const { client } = await connect(data);

    const result = await client.callTool({
      name: "spool_list_posts",
      arguments: {
        limit: 5,
        offset: 10,
        mediaType: "IMAGE",
        since: "2026-10-01",
        sort: "views",
      },
    });

    expect(data.listPosts).toHaveBeenCalledWith({
      limit: 5,
      offset: 10,
      mediaType: "IMAGE",
      since: "2026-10-01",
      sort: "views",
      order: "desc",
    });
    expect(readJson(result).pagination.total).toBe(1);
  });

  it("routes search text through the same post query", async () => {
    const data = fakeData();
    const { client } = await connect(data);

    await client.callTool({
      name: "spool_search_posts",
      arguments: { query: "AI", limit: 3 },
    });

    expect(data.listPosts).toHaveBeenCalledWith(
      expect.objectContaining({ query: "AI", limit: 3 }),
    );
  });

  it("returns an MCP error result when a post is missing", async () => {
    const data = fakeData({ getPost: vi.fn(async () => null) });
    const { client } = await connect(data);

    const result = (await client.callTool({
      name: "spool_get_post",
      arguments: { post: "nope" },
    })) as { isError?: boolean; content: { text: string }[] };

    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text).error).toContain("No post found");
  });

  it("rejects overview requests beyond the tool's guard rails", async () => {
    const data = fakeData();
    const { client } = await connect(data);

    const result = (await client.callTool({
      name: "spool_get_overview",
      arguments: { topPosts: 50 },
    })) as { isError?: boolean; content: { text: string }[] };

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Too big");
    expect(data.getOverview).not.toHaveBeenCalled();
  });

  it("reports an empty brand voice instead of failing", async () => {
    const { client } = await connect(fakeData());
    const result = await client.callTool({
      name: "spool_get_brand_voice",
      arguments: {},
    });
    expect(readJson(result)).toMatchObject({ available: false });
  });
});
