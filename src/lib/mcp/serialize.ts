import type { Json } from "@/lib/supabase/database.types";
import type {
  BrandVoice,
  GrowthPoint,
  GrowthSeries,
  MediaBreakdownEntry,
  Overview,
  OverviewTopPost,
  PostDetail,
  PostLink,
  PostListResult,
  PostMetricSnapshot,
  PostMetrics,
  PostReplySummary,
  PostSummary,
} from "@/lib/mcp/types";

const MS_PER_DAY = 86_400_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function toStringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

interface MetricFields {
  views: unknown;
  likes: unknown;
  replies: unknown;
  reposts: unknown;
  quotes: unknown;
  shares: unknown;
}

export function metricsFrom(fields: MetricFields): PostMetrics {
  const views = toNumber(fields.views);
  const likes = toNumber(fields.likes);
  const replies = toNumber(fields.replies);
  const reposts = toNumber(fields.reposts);
  const quotes = toNumber(fields.quotes);
  const shares = toNumber(fields.shares);

  return {
    views,
    likes,
    replies,
    reposts,
    quotes,
    shares,
    interactions: likes + replies + reposts + quotes + shares,
  };
}

function linkFrom(row: {
  link_attachment_url: unknown;
  link_title: unknown;
  link_site_name: unknown;
}): PostLink | null {
  const url = toStringOrNull(row.link_attachment_url);
  if (!url) return null;
  return {
    url,
    title: toStringOrNull(row.link_title),
    siteName: toStringOrNull(row.link_site_name),
  };
}

/** A row from `get_posts_for_agent`. */
export interface AgentPostRow {
  id: string;
  threads_media_id: string;
  media_type: string;
  post_text: string | null;
  permalink: string | null;
  published_at: string;
  views: number;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  shares: number;
  engagement_rate: number;
  topic_tag: string | null;
  is_quote_post: boolean;
  link_title: string | null;
  link_site_name: string | null;
  link_attachment_url: string | null;
  total_count: number;
}

export function parsePostSummary(row: AgentPostRow): PostSummary {
  return {
    id: row.id,
    threadsMediaId: row.threads_media_id,
    mediaType: row.media_type,
    text: toStringOrNull(row.post_text),
    permalink: toStringOrNull(row.permalink),
    publishedAt: row.published_at,
    topicTag: toStringOrNull(row.topic_tag),
    isQuotePost: Boolean(row.is_quote_post),
    link: linkFrom(row),
    metrics: metricsFrom(row),
    engagementRatePercent: round2(toNumber(row.engagement_rate)),
  };
}

export function parsePostList(
  rows: AgentPostRow[],
  limit: number,
  offset: number,
): PostListResult {
  const posts = rows.map(parsePostSummary);
  const total = rows.length > 0 ? toNumber(rows[0].total_count) : 0;
  return {
    posts,
    pagination: {
      total,
      limit,
      offset,
      hasMore: offset + posts.length < total,
    },
  };
}

/** A row from `get_posts_overview_window`. */
export interface OverviewRow {
  total_posts: number;
  total_views: number;
  total_interactions: number;
  engagement_rate: number;
  first_published_at: string | null;
  last_published_at: string | null;
  media_breakdown: Json;
  top_posts: Json;
}

function parseBreakdown(value: Json): MediaBreakdownEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: MediaBreakdownEntry[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    entries.push({
      mediaType: toStringOrNull(item.media_type) ?? "TEXT",
      posts: toNumber(item.posts),
      views: toNumber(item.views),
      avgViews: toNumber(item.avg_views),
      engagementRatePercent: round2(toNumber(item.engagement_rate)),
    });
  }
  return entries;
}

function parseTopPost(value: unknown): OverviewTopPost | null {
  if (!isRecord(value)) return null;
  return {
    id: toStringOrNull(value.id) ?? "",
    text: toStringOrNull(value.post_text),
    mediaType: toStringOrNull(value.media_type) ?? "TEXT",
    topicTag: toStringOrNull(value.topic_tag),
    permalink: toStringOrNull(value.permalink),
    publishedAt: toStringOrNull(value.published_at) ?? "",
    metrics: metricsFrom({
      views: value.views,
      likes: value.likes,
      replies: value.replies,
      reposts: value.reposts,
      quotes: value.quotes,
      shares: value.shares,
    }),
    engagementRatePercent: round2(toNumber(value.engagement_rate)),
  };
}

/**
 * Posts per week across the window. Null when the window covers less than a
 * day, where a rate would be noise.
 */
export function postsPerWeek(
  totalPosts: number,
  first: string | null,
  last: string | null,
): number | null {
  if (!first || !last || totalPosts < 2) return null;
  const spanMs = new Date(last).getTime() - new Date(first).getTime();
  if (!Number.isFinite(spanMs) || spanMs < MS_PER_DAY) return null;
  return round2(totalPosts / (spanMs / MS_PER_DAY / 7));
}

export function parseOverview(
  row: OverviewRow | null | undefined,
  account: { username: string | null },
  range: { since: string | null; until: string | null },
): Overview {
  const totalPosts = toNumber(row?.total_posts);
  const first = toStringOrNull(row?.first_published_at);
  const last = toStringOrNull(row?.last_published_at);

  return {
    account: { username: account.username },
    range,
    totals: {
      posts: totalPosts,
      views: toNumber(row?.total_views),
      interactions: toNumber(row?.total_interactions),
      engagementRatePercent: round2(toNumber(row?.engagement_rate)),
    },
    cadence: {
      firstPostAt: first,
      lastPostAt: last,
      postsPerWeek: postsPerWeek(totalPosts, first, last),
    },
    mediaBreakdown: parseBreakdown(row?.media_breakdown ?? []),
    topPosts: Array.isArray(row?.top_posts)
      ? row.top_posts
          .map(parseTopPost)
          .filter((post): post is OverviewTopPost => post !== null)
      : [],
  };
}

export function parseMetricSnapshot(row: {
  fetched_at: string | null;
  views: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  quotes: number | null;
  shares: number | null;
}): PostMetricSnapshot {
  return {
    fetchedAt: row.fetched_at ?? "",
    metrics: metricsFrom(row),
  };
}

export function parseReplies(
  rows: { text: string | null; word_count: number | null; replied_at: string | null }[],
  total: number,
): PostDetail["replies"] {
  const items: PostReplySummary[] = rows.map((row) => ({
    text: row.text,
    repliedAt: row.replied_at,
    wordCount: row.word_count,
  }));
  return { total, items };
}

export function parseGrowth(
  rows: { date: string; followers_count: number | null; views: number | null }[],
): GrowthSeries {
  const points: GrowthPoint[] = rows.map((row) => ({
    date: row.date,
    followers: row.followers_count,
    views: row.views,
  }));

  const followerValues = points
    .map((point) => point.followers)
    .filter((value): value is number => value !== null);

  const first = followerValues.length > 0 ? followerValues[0] : null;
  const last =
    followerValues.length > 0 ? followerValues[followerValues.length - 1] : null;

  return {
    since: points.length > 0 ? points[0].date : null,
    until: points.length > 0 ? points[points.length - 1].date : null,
    points,
    followers: {
      first,
      last,
      change: first !== null && last !== null ? last - first : null,
    },
    viewsRecorded: points.reduce((sum, point) => sum + (point.views ?? 0), 0),
  };
}

export function parseBrandVoice(row: {
  profile: Json;
  source_post_count: number;
  confidence_tier: string;
  updated_at: string;
}): BrandVoice {
  return {
    profile: row.profile,
    sourcePostCount: toNumber(row.source_post_count),
    confidenceTier: row.confidence_tier,
    updatedAt: row.updated_at,
  };
}
