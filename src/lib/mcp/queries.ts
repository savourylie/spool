import { createAdminClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import type {
  BrandVoice,
  GrowthSeries,
  Overview,
  PostDetail,
  PostListResult,
  PostMetrics,
  PostQuery,
  PostSummary,
} from "@/lib/mcp/types";
import {
  parseBrandVoice,
  parseGrowth,
  parseMetricSnapshot,
  parseOverview,
  parsePostList,
  parseReplies,
  round2,
  type AgentPostRow,
  type OverviewRow,
} from "@/lib/mcp/serialize";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POST_PERMALINK_SHORTCODE_RE = /\/post\/([A-Za-z0-9_-]+)/;

type PostRow = Database["public"]["Tables"]["posts"]["Row"];

function permalinkShortcode(permalink: string | null): string | null {
  if (!permalink) return null;
  return POST_PERMALINK_SHORTCODE_RE.exec(permalink)?.[1] ?? null;
}

export const POSTS_PER_PAGE = 20;
export const MAX_POSTS_PER_PAGE = 100;
export const REPLY_PREVIEW_LIMIT = 20;
export const METRIC_HISTORY_LIMIT = 10;

export interface McpPrincipal {
  userId: string;
  username: string | null;
}

/**
 * Normalizes a date input to `YYYY-MM-DD`. The SQL functions treat the upper
 * bound as an inclusive calendar day, so truncating keeps that contract even
 * when a caller passes a full timestamp.
 */
export function normalizeDateBound(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(
      `Invalid date "${value}". Use YYYY-MM-DD or an ISO 8601 timestamp.`,
    );
  }
  return parsed.toISOString().slice(0, 10);
}

export function clampLimit(value: number | undefined, fallback = POSTS_PER_PAGE): number {
  const requested = Math.trunc(value ?? fallback);
  return Math.min(MAX_POSTS_PER_PAGE, Math.max(1, requested));
}

export function clampOffset(value: number | undefined): number {
  return Math.max(0, Math.trunc(value ?? 0));
}

function engagementRate(metrics: PostMetrics): number {
  if (metrics.views <= 0) return 0;
  return round2((metrics.interactions / metrics.views) * 100);
}

/**
 * The data access surface used by the MCP tools. Separate from the tools so
 * tests can supply fakes without a database.
 */
export interface McpDataAccess {
  listPosts(input: PostQuery): Promise<PostListResult>;
  getPost(ref: string, options: { includeReplies: boolean }): Promise<PostDetail | null>;
  getOverview(input: {
    since?: string;
    until?: string;
    topLimit: number;
  }): Promise<Overview>;
  getGrowth(input: { days: number }): Promise<GrowthSeries>;
  getBrandVoice(): Promise<BrandVoice | null>;
}

export function createSupabaseMcpData(principal: McpPrincipal): McpDataAccess {
  const supabase = createAdminClient();
  const { userId, username } = principal;

  /**
   * Looks a post up by Spool id, Threads media id, or permalink. Permalinks
   * can point at threads.net or threads.com and may carry a different
   * username, so URLs fall back to matching the post shortcode.
   */
  async function findPostRow(value: string): Promise<PostRow | null> {
    const selectPost = () =>
      supabase.from("posts").select("*").eq("user_id", userId);

    if (UUID_RE.test(value)) {
      const { data, error } = await selectPost().eq("id", value).maybeSingle();
      if (error) throw new Error(`Could not load post: ${error.message}`);
      return data;
    }

    if (/^https?:\/\//i.test(value)) {
      const { data: exact, error } = await selectPost()
        .eq("permalink", value)
        .maybeSingle();
      if (error) throw new Error(`Could not load post: ${error.message}`);
      if (exact) return exact;

      const shortcode = POST_PERMALINK_SHORTCODE_RE.exec(value)?.[1];
      if (!shortcode) return null;

      const { data: candidates, error: candidateError } = await supabase
        .from("posts")
        .select("id, permalink")
        .eq("user_id", userId)
        .like("permalink", `%/${shortcode}`)
        .limit(10);
      if (candidateError) {
        throw new Error(`Could not load post: ${candidateError.message}`);
      }

      const match = (candidates ?? []).find(
        (row) => permalinkShortcode(row.permalink) === shortcode,
      );
      if (!match) return null;

      const { data, error: byIdError } = await selectPost()
        .eq("id", match.id)
        .maybeSingle();
      if (byIdError) throw new Error(`Could not load post: ${byIdError.message}`);
      return data;
    }

    const { data, error } = await selectPost()
      .eq("threads_media_id", value)
      .maybeSingle();
    if (error) throw new Error(`Could not load post: ${error.message}`);
    return data;
  }

  return {
    async listPosts(input) {
      const limit = clampLimit(input.limit);
      const offset = clampOffset(input.offset);
      const query = input.query?.trim() || undefined;

      const args = {
        p_user_id: userId,
        p_query: query,
        p_media_types: input.mediaType ? [input.mediaType] : undefined,
        p_date_from: normalizeDateBound(input.since) ?? undefined,
        p_date_to: normalizeDateBound(input.until) ?? undefined,
        p_sort_column: input.sort ?? "published_at",
        p_sort_order: input.order ?? "desc",
        p_limit: limit,
        p_offset: offset,
      };

      const { data, error } = await supabase.rpc("get_posts_for_agent", args);
      if (error) throw new Error(`Could not list posts: ${error.message}`);

      const rows = (data ?? []) as AgentPostRow[];

      // An offset past the end returns no rows, which would otherwise look
      // like an empty account. Re-read one row to keep `total` honest.
      if (rows.length === 0 && offset > 0) {
        const { data: firstPage, error: countError } = await supabase.rpc(
          "get_posts_for_agent",
          { ...args, p_limit: 1, p_offset: 0 },
        );
        if (countError) {
          throw new Error(`Could not list posts: ${countError.message}`);
        }
        const total = (firstPage as AgentPostRow[] | null)?.[0]?.total_count ?? 0;
        return {
          posts: [],
          pagination: { total: Number(total), limit, offset, hasMore: false },
        };
      }

      return parsePostList(rows, limit, offset);
    },

    async getPost(ref, options) {
      const value = ref.trim();
      if (!value) return null;

      const post = await findPostRow(value);
      if (!post) return null;

      const [metricsResult, repliesResult] = await Promise.all([
        supabase
          .from("post_metrics")
          .select("fetched_at, views, likes, replies, reposts, quotes, shares")
          .eq("post_id", post.id)
          .order("fetched_at", { ascending: false })
          .limit(METRIC_HISTORY_LIMIT),
        options.includeReplies
          ? supabase
              .from("post_replies")
              .select("text, word_count, replied_at", { count: "exact" })
              .eq("post_id", post.id)
              .order("replied_at", { ascending: false })
              .limit(REPLY_PREVIEW_LIMIT)
          : Promise.resolve({ data: null, count: null, error: null }),
      ]);

      if (metricsResult.error) {
        throw new Error(
          `Could not load post metrics: ${metricsResult.error.message}`,
        );
      }
      if (repliesResult.error) {
        throw new Error(
          `Could not load post replies: ${repliesResult.error.message}`,
        );
      }

      const history = (metricsResult.data ?? []).map(parseMetricSnapshot);
      const latest = history[0]?.metrics ?? {
        views: 0,
        likes: 0,
        replies: 0,
        reposts: 0,
        quotes: 0,
        shares: 0,
        interactions: 0,
      };

      const summary: PostSummary = {
        id: post.id,
        threadsMediaId: post.threads_media_id,
        mediaType: post.media_type,
        text: post.text_full ?? post.text_preview,
        permalink: post.permalink,
        publishedAt: post.published_at,
        topicTag: post.topic_tag,
        isQuotePost: post.is_quote_post,
        link: post.link_attachment_url
          ? {
              url: post.link_attachment_url,
              title: post.link_title,
              siteName: post.link_site_name,
            }
          : null,
        metrics: latest,
        engagementRatePercent: engagementRate(latest),
      };

      return {
        ...summary,
        media:
          post.media_url || post.thumbnail_url || post.children
            ? {
                url: post.media_url,
                thumbnailUrl: post.thumbnail_url,
                altText: post.alt_text,
                productType: post.media_product_type,
                gifUrl: post.gif_url,
                children: post.children,
              }
            : null,
        quotedPostId: post.quoted_post_id,
        metricHistory: history,
        replies: options.includeReplies
          ? parseReplies(repliesResult.data ?? [], repliesResult.count ?? 0)
          : null,
      };
    },

    async getOverview(input) {
      const since = normalizeDateBound(input.since);
      const until = normalizeDateBound(input.until);

      const { data, error } = await supabase.rpc("get_posts_overview_window", {
        p_user_id: userId,
        p_date_from: since ?? undefined,
        p_date_to: until ?? undefined,
        p_top_limit: Math.min(
          10,
          Math.max(
            1,
            Number.isFinite(input.topLimit) ? Math.trunc(input.topLimit) : 5,
          ),
        ),
      });

      if (error) throw new Error(`Could not load overview: ${error.message}`);

      const row = Array.isArray(data) && data.length > 0
        ? (data[0] as OverviewRow)
        : null;

      return parseOverview(row, { username }, { since, until });
    },

    async getGrowth(input) {
      const requested = Number.isFinite(input.days) ? Math.trunc(input.days) : 30;
      const days = Math.min(365, Math.max(7, requested));
      const since = new Date(Date.now() - (days - 1) * 86_400_000)
        .toISOString()
        .slice(0, 10);

      const { data, error } = await supabase
        .from("daily_stats")
        .select("date, followers_count, views")
        .eq("user_id", userId)
        .gte("date", since)
        .order("date", { ascending: true })
        .limit(days + 5);

      if (error) throw new Error(`Could not load growth: ${error.message}`);

      return parseGrowth(data ?? []);
    },

    async getBrandVoice() {
      const { data, error } = await supabase
        .from("brand_voice_profiles")
        .select("profile, source_post_count, confidence_tier, updated_at")
        .eq("user_id", userId)
        .maybeSingle();

      if (error) throw new Error(`Could not load brand voice: ${error.message}`);
      return data ? parseBrandVoice(data) : null;
    },
  };
}
