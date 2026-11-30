/**
 * Shapes returned by the Spool MCP tools.
 *
 * These are deliberately flatter and more explicit than the database rows:
 * `engagementRatePercent` is a percentage, `interactions` is pre-summed, and
 * every post uses camelCase so an agent can use the JSON without a schema
 * guide.
 */

export interface PostMetrics {
  views: number;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  shares: number;
  interactions: number;
}

export interface PostLink {
  url: string;
  title: string | null;
  siteName: string | null;
}

export interface PostSummary {
  id: string;
  threadsMediaId: string;
  mediaType: string;
  text: string | null;
  permalink: string | null;
  publishedAt: string;
  topicTag: string | null;
  isQuotePost: boolean;
  link: PostLink | null;
  metrics: PostMetrics;
  engagementRatePercent: number;
}

export const POST_SORT_COLUMNS = [
  "published_at",
  "views",
  "likes",
  "replies",
  "reposts",
  "quotes",
  "shares",
  "engagement_rate",
] as const;

export type PostSortColumn = (typeof POST_SORT_COLUMNS)[number];

export const MEDIA_TYPES = ["TEXT", "IMAGE", "VIDEO", "CAROUSEL"] as const;

export type MediaType = (typeof MEDIA_TYPES)[number];

export interface PostQuery {
  query?: string;
  mediaType?: MediaType;
  since?: string;
  until?: string;
  sort?: PostSortColumn;
  order?: "asc" | "desc";
  limit?: number;
  offset?: number;
}

export interface PostListResult {
  posts: PostSummary[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
    hasMore: boolean;
  };
}

export interface PostMetricSnapshot {
  fetchedAt: string;
  metrics: PostMetrics;
}

export interface PostReplySummary {
  text: string | null;
  repliedAt: string | null;
  wordCount: number | null;
}

export interface PostDetail extends PostSummary {
  media: {
    url: string | null;
    thumbnailUrl: string | null;
    altText: string | null;
    productType: string | null;
    gifUrl: string | null;
    children: unknown;
  } | null;
  quotedPostId: string | null;
  metricHistory: PostMetricSnapshot[];
  replies: {
    total: number;
    items: PostReplySummary[];
  } | null;
}

export interface MediaBreakdownEntry {
  mediaType: string;
  posts: number;
  views: number;
  avgViews: number;
  engagementRatePercent: number;
}

export interface OverviewTopPost {
  id: string;
  text: string | null;
  mediaType: string;
  topicTag: string | null;
  permalink: string | null;
  publishedAt: string;
  metrics: PostMetrics;
  engagementRatePercent: number;
}

export interface Overview {
  account: {
    username: string | null;
  };
  range: {
    since: string | null;
    until: string | null;
  };
  totals: {
    posts: number;
    views: number;
    interactions: number;
    engagementRatePercent: number;
  };
  cadence: {
    firstPostAt: string | null;
    lastPostAt: string | null;
    postsPerWeek: number | null;
  };
  mediaBreakdown: MediaBreakdownEntry[];
  topPosts: OverviewTopPost[];
}

export interface GrowthPoint {
  date: string;
  followers: number | null;
  views: number | null;
}

export interface GrowthSeries {
  since: string | null;
  until: string | null;
  points: GrowthPoint[];
  followers: {
    first: number | null;
    last: number | null;
    change: number | null;
  };
  viewsRecorded: number;
}

export interface BrandVoice {
  profile: unknown;
  sourcePostCount: number;
  confidenceTier: string;
  updatedAt: string;
}
