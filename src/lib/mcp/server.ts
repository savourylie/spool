import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { McpPrincipal, McpDataAccess } from "@/lib/mcp/queries";
import { MEDIA_TYPES, POST_SORT_COLUMNS } from "@/lib/mcp/types";

const SERVER_INSTRUCTIONS = [
  "Spool is a Threads analytics workspace. Every tool reads only the authenticated account's own posts and stats; nothing here is writeable.",
  "Start with spool_get_overview to learn the account and what performs. Use spool_list_posts or spool_search_posts to find posts, and spool_get_post for one post's full text, metric history, and replies.",
  "engagementRatePercent is (likes + replies + reposts + quotes + shares) / views, expressed as a percentage. Metrics are the latest snapshot Spool has for a post; older posts may not have been refreshed recently.",
].join("\n");

function jsonResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  };
}

function errorResult(message: string) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: message }),
      },
    ],
    isError: true,
  };
}

function readOnly(title: string) {
  return {
    title,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  };
}

/**
 * Builds the Spool MCP server for one authenticated account.
 *
 * Tools are read-only and return compact JSON. Data access is injected so the
 * tool contracts can be tested without a database.
 */
export function createSpoolMcpServer(
  principal: McpPrincipal,
  data: McpDataAccess,
): McpServer {
  const server = new McpServer(
    { name: "spool", version: "1.0.0" },
    { instructions: SERVER_INSTRUCTIONS },
  );

  server.registerTool(
    "spool_get_overview",
    {
      ...readOnly("Account overview"),
      description:
        "Summarize the account's Threads performance over a date window: totals (posts, views, interactions, engagement rate), posting cadence, a per-media-type breakdown, and the best posts. Start here to learn what data exists and what works. engagementRatePercent is a percentage of views.",
      inputSchema: {
        since: z
          .string()
          .optional()
          .describe(
            "Only include posts published on or after this date (YYYY-MM-DD or ISO 8601). Omit for all time.",
          ),
        until: z
          .string()
          .optional()
          .describe(
            "Only include posts published on or before this date (YYYY-MM-DD or ISO 8601). Omit for all time.",
          ),
        topPosts: z
          .number()
          .int()
          .min(1)
          .max(10)
          .default(5)
          .describe("How many top posts to return, ranked by views."),
      },
    },
    async ({ since, until, topPosts }) => {
      try {
        return jsonResult(
          await data.getOverview({ since, until, topLimit: topPosts }),
        );
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : "Could not load the overview.",
        );
      }
    },
  );

  server.registerTool(
    "spool_list_posts",
    {
      ...readOnly("List posts"),
      description:
        "List the account's own Threads posts with full text, permalink, topic tag, media type, link, and latest metrics. Newest first by default. Use offset to page through results, or sort by views/engagement_rate to find the best performers.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(20)
          .describe("Posts per page, 1-100."),
        offset: z
          .number()
          .int()
          .min(0)
          .default(0)
          .describe("Number of posts to skip, for pagination."),
        since: z
          .string()
          .optional()
          .describe("Only posts published on or after this date."),
        until: z
          .string()
          .optional()
          .describe("Only posts published on or before this date."),
        mediaType: z
          .enum(MEDIA_TYPES)
          .optional()
          .describe("Restrict to one media type."),
        sort: z
          .enum(POST_SORT_COLUMNS)
          .default("published_at")
          .describe("Metric to sort by. Defaults to published_at."),
        order: z
          .enum(["asc", "desc"])
          .default("desc")
          .describe("Sort direction. Defaults to desc (newest or largest first)."),
      },
    },
    async (input) => {
      try {
        return jsonResult(await data.listPosts(input));
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : "Could not list posts.",
        );
      }
    },
  );

  server.registerTool(
    "spool_search_posts",
    {
      ...readOnly("Search posts"),
      description:
        "Search the account's past posts by text. Case-insensitive substring match over the full post text, so English and Chinese both work. Returns the same fields and metrics as spool_list_posts; sort by views to find the best posts about a topic.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("Text to look for inside the post body. Not a fuzzy or semantic search."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(20)
          .describe("Matches per page, 1-100."),
        offset: z
          .number()
          .int()
          .min(0)
          .default(0)
          .describe("Number of matches to skip, for pagination."),
        since: z
          .string()
          .optional()
          .describe("Only posts published on or after this date."),
        until: z
          .string()
          .optional()
          .describe("Only posts published on or before this date."),
        mediaType: z
          .enum(MEDIA_TYPES)
          .optional()
          .describe("Restrict to one media type."),
        sort: z
          .enum(POST_SORT_COLUMNS)
          .default("published_at")
          .describe("Metric to sort by. Defaults to published_at."),
        order: z
          .enum(["asc", "desc"])
          .default("desc")
          .describe("Sort direction. Defaults to desc."),
      },
    },
    async ({ query, ...rest }) => {
      try {
        return jsonResult(await data.listPosts({ ...rest, query }));
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : "Could not search posts.",
        );
      }
    },
  );

  server.registerTool(
    "spool_get_post",
    {
      ...readOnly("Get post"),
      description:
        "Get one post in full: text, media, link, latest metrics, recent metric snapshots, and the most recent replies. Identify the post by the id returned by spool_list_posts, its Threads media id, or its permalink URL.",
      inputSchema: {
        post: z
          .string()
          .min(1)
          .describe(
            "Post UUID from spool_list_posts, a Threads media id, or a permalink URL.",
          ),
        includeReplies: z
          .boolean()
          .default(true)
          .describe("Include the most recent replies stored for this post."),
      },
    },
    async ({ post, includeReplies }) => {
      try {
        const detail = await data.getPost(post, { includeReplies });
        if (!detail) {
          return errorResult(
            `No post found for "${post}" in this account.`,
          );
        }
        return jsonResult(detail);
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : "Could not load the post.",
        );
      }
    },
  );

  server.registerTool(
    "spool_get_growth",
    {
      ...readOnly("Follower growth"),
      description:
        "Daily follower counts (and any recorded daily views) for the last N days, ending today. Use it for audience-growth questions. Missing dates mean no snapshot was recorded that day, not zero followers.",
      inputSchema: {
        days: z
          .number()
          .int()
          .min(7)
          .max(365)
          .default(30)
          .describe("How many days back to include, 7-365."),
      },
    },
    async ({ days }) => {
      try {
        return jsonResult(await data.getGrowth({ days }));
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : "Could not load growth.",
        );
      }
    },
  );

  server.registerTool(
    "spool_get_brand_voice",
    {
      ...readOnly("Brand voice"),
      description:
        "The writing-style profile Spool extracted from the account's own posts: 11 dimensions with example excerpts. Read it before drafting in the user's voice. Returns an empty state when no profile has been generated yet.",
      inputSchema: {},
    },
    async () => {
      try {
        const voice = await data.getBrandVoice();
        if (!voice) {
          return jsonResult({
            available: false,
            hint: "No brand voice profile yet. The account owner can generate one from Spool's Understand → Voice page.",
          });
        }
        return jsonResult({ available: true, ...voice });
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : "Could not load brand voice.",
        );
      }
    },
  );

  return server;
}
