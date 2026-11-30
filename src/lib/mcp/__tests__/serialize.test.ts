import { describe, expect, it } from "vitest";

import {
  parseGrowth,
  parseOverview,
  parsePostList,
  parsePostSummary,
  parseReplies,
  postsPerWeek,
  round2,
  type AgentPostRow,
  type OverviewRow,
} from "@/lib/mcp/serialize";

function postRow(overrides: Partial<AgentPostRow> = {}): AgentPostRow {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    threads_media_id: "123456",
    media_type: "TEXT",
    post_text: "Hello world",
    permalink: "https://www.threads.net/@calvin/post/abc",
    published_at: "2026-10-01T09:00:00.000Z",
    views: 1000,
    likes: 30,
    replies: 4,
    reposts: 2,
    quotes: 1,
    shares: 3,
    engagement_rate: 4,
    topic_tag: "ai",
    is_quote_post: false,
    link_title: null,
    link_site_name: null,
    link_attachment_url: null,
    total_count: 1,
    ...overrides,
  };
}

describe("parsePostSummary", () => {
  it("sums interactions and rounds the engagement rate", () => {
    const post = parsePostSummary(postRow());
    expect(post.metrics.interactions).toBe(40);
    expect(post.engagementRatePercent).toBe(4);
    expect(post.link).toBeNull();
  });

  it("builds a link object when a link attachment exists", () => {
    const post = parsePostSummary(
      postRow({
        link_attachment_url: "https://example.com/article",
        link_title: "An article",
        link_site_name: "Example",
      }),
    );
    expect(post.link).toEqual({
      url: "https://example.com/article",
      title: "An article",
      siteName: "Example",
    });
  });

  it("coerces missing text fields to null", () => {
    const post = parsePostSummary(
      postRow({
        post_text: null as unknown as string,
        permalink: null as unknown as string,
        topic_tag: null as unknown as string,
      }),
    );
    expect(post.text).toBeNull();
    expect(post.permalink).toBeNull();
    expect(post.topicTag).toBeNull();
  });
});

describe("parsePostList", () => {
  it("computes pagination from total_count", () => {
    const rows = Array.from({ length: 3 }, (_, index) =>
      postRow({ total_count: 25, threads_media_id: String(index) }),
    );
    const page = parsePostList(rows, 3, 6);
    expect(page.pagination).toEqual({
      total: 25,
      limit: 3,
      offset: 6,
      hasMore: true,
    });
  });

  it("reports the last page", () => {
    const page = parsePostList([postRow({ total_count: 1 })], 20, 0);
    expect(page.pagination.hasMore).toBe(false);
  });

  it("returns an empty page when nothing matched", () => {
    expect(parsePostList([], 20, 0)).toEqual({
      posts: [],
      pagination: { total: 0, limit: 20, offset: 0, hasMore: false },
    });
  });
});

describe("postsPerWeek", () => {
  it("returns null for a window shorter than a day", () => {
    expect(postsPerWeek(10, "2026-10-01T00:00:00Z", "2026-10-01T12:00:00Z")).toBeNull();
    expect(postsPerWeek(1, "2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")).toBeNull();
  });

  it("computes a weekly rate across the span", () => {
    // 8 posts across 28 days = 2 per week.
    expect(postsPerWeek(8, "2026-10-01T00:00:00Z", "2026-10-29T00:00:00Z")).toBe(2);
  });
});

describe("parseOverview", () => {
  it("parses totals, cadence, breakdown, and top posts", () => {
    const row: OverviewRow = {
      total_posts: 8,
      total_views: 8000,
      total_interactions: 320,
      engagement_rate: 4,
      first_published_at: "2026-10-01T00:00:00Z",
      last_published_at: "2026-10-29T00:00:00Z",
      media_breakdown: [
        {
          media_type: "TEXT",
          posts: 6,
          views: 6000,
          avg_views: 1000,
          engagement_rate: 3.5,
        },
      ],
      top_posts: [
        {
          id: "p1",
          post_text: "Top post",
          media_type: "TEXT",
          topic_tag: "ai",
          permalink: "https://threads.net/p",
          published_at: "2026-10-20T00:00:00Z",
          views: 5000,
          likes: 100,
          replies: 10,
          reposts: 5,
          quotes: 2,
          shares: 3,
          engagement_rate: 2.4,
        },
      ],
    };

    const overview = parseOverview(row, { username: "calvin" }, {
      since: "2026-10-01",
      until: "2026-10-31",
    });

    expect(overview.account.username).toBe("calvin");
    expect(overview.range).toEqual({ since: "2026-10-01", until: "2026-10-31" });
    expect(overview.totals.posts).toBe(8);
    expect(overview.cadence.postsPerWeek).toBe(2);
    expect(overview.mediaBreakdown[0].engagementRatePercent).toBe(3.5);
    expect(overview.topPosts[0].metrics.interactions).toBe(120);
  });

  it("returns zeroed data when the window has no posts", () => {
    const overview = parseOverview(
      {
        total_posts: 0,
        total_views: 0,
        total_interactions: 0,
        engagement_rate: 0,
        first_published_at: null,
        last_published_at: null,
        media_breakdown: [],
        top_posts: [],
      },
      { username: null },
      { since: null, until: null },
    );
    expect(overview.totals.posts).toBe(0);
    expect(overview.cadence.firstPostAt).toBeNull();
    expect(overview.topPosts).toEqual([]);
  });
});

describe("parseMetricSnapshot / parseReplies / parseGrowth", () => {
  it("computes follower change across points", () => {
    const growth = parseGrowth([
      { date: "2026-10-01", followers_count: 1000, views: null },
      { date: "2026-10-02", followers_count: null, views: 50 },
      { date: "2026-10-03", followers_count: 1040, views: 30 },
    ]);
    expect(growth.points).toHaveLength(3);
    expect(growth.followers).toEqual({ first: 1000, last: 1040, change: 40 });
    expect(growth.viewsRecorded).toBe(80);
  });

  it("keeps a reply total separate from the preview rows", () => {
    const replies = parseReplies(
      [{ text: "Nice", word_count: 1, replied_at: "2026-10-01T00:00:00Z" }],
      12,
    );
    expect(replies?.total).toBe(12);
    expect(replies?.items).toHaveLength(1);
  });
});

describe("round2", () => {
  it("keeps two decimals", () => {
    expect(round2(3.14159)).toBe(3.14);
    expect(round2(0)).toBe(0);
  });
});
