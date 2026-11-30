-- MCP access: per-user bearer tokens plus the read-only queries the MCP
-- server exposes. Tokens are stored as SHA-256 hashes; the plaintext is shown
-- once when created and never persisted.
--
-- The MCP endpoint authenticates with a bearer token instead of the browser
-- session cookie so an external agent (MausBot, Claude, Cursor...) can read
-- the account's posts and metrics without a browser.

CREATE TABLE IF NOT EXISTS mcp_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL,
  token_hash   text UNIQUE NOT NULL,
  token_prefix text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

COMMENT ON TABLE mcp_tokens IS
  'Bearer tokens for the Spool MCP server. Only SHA-256 hashes are stored.';

CREATE INDEX IF NOT EXISTS idx_mcp_tokens_user
  ON mcp_tokens (user_id, created_at DESC);

-- No policies: the MCP API and the token management routes use the service
-- role. Browser sessions never read this table directly.
ALTER TABLE mcp_tokens ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- Post list + text search for agents.
--
-- Mirrors get_posts_with_metrics but adds a case-insensitive substring search
-- over the post text, keeps only the fields an agent needs, and caps paging so
-- one call can never pull the whole table. `strpos(lower(...))` is used
-- instead of ILIKE so `%` and `_` in the query are literal, and works for CJK
-- text that Postgres' default full-text search does not tokenize.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION get_posts_for_agent(
  p_user_id uuid,
  p_query text DEFAULT NULL,
  p_media_types text[] DEFAULT NULL,
  p_date_from timestamptz DEFAULT NULL,
  p_date_to timestamptz DEFAULT NULL,
  p_sort_column text DEFAULT 'published_at',
  p_sort_order text DEFAULT 'desc',
  p_limit int DEFAULT 20,
  p_offset int DEFAULT 0
)
RETURNS TABLE (
  id text,
  threads_media_id text,
  media_type text,
  post_text text,
  permalink text,
  published_at timestamptz,
  views bigint,
  likes bigint,
  replies bigint,
  reposts bigint,
  quotes bigint,
  shares bigint,
  engagement_rate numeric,
  topic_tag text,
  is_quote_post boolean,
  link_title text,
  link_site_name text,
  link_attachment_url text,
  total_count bigint
)
LANGUAGE sql STABLE
AS $$
  WITH latest_metrics AS (
    SELECT DISTINCT ON (pm.post_id)
      pm.post_id,
      pm.views,
      pm.likes,
      pm.replies,
      pm.reposts,
      pm.quotes,
      pm.shares
    FROM post_metrics pm
    INNER JOIN posts p ON p.id = pm.post_id
    WHERE p.user_id = p_user_id
    ORDER BY pm.post_id, pm.fetched_at DESC
  ),
  joined AS (
    SELECT
      p.id,
      p.threads_media_id,
      p.media_type,
      COALESCE(p.text_full, p.text_preview) AS post_text,
      p.permalink,
      p.published_at,
      COALESCE(m.views, 0)    AS views,
      COALESCE(m.likes, 0)    AS likes,
      COALESCE(m.replies, 0)  AS replies,
      COALESCE(m.reposts, 0)  AS reposts,
      COALESCE(m.quotes, 0)   AS quotes,
      COALESCE(m.shares, 0)   AS shares,
      CASE WHEN COALESCE(m.views, 0) > 0
        THEN (COALESCE(m.likes, 0) + COALESCE(m.replies, 0) + COALESCE(m.reposts, 0)
              + COALESCE(m.quotes, 0) + COALESCE(m.shares, 0))::numeric
              / m.views * 100
        ELSE 0
      END AS engagement_rate,
      p.topic_tag,
      p.is_quote_post,
      p.link_title,
      p.link_site_name,
      p.link_attachment_url,
      COUNT(*) OVER () AS total_count
    FROM posts p
    LEFT JOIN latest_metrics m ON m.post_id = p.id
    WHERE p.user_id = p_user_id
      AND (p_media_types IS NULL OR p.media_type = ANY(p_media_types))
      AND (p_date_from IS NULL OR p.published_at >= p_date_from)
      AND (p_date_to IS NULL OR p.published_at < p_date_to + interval '1 day')
      AND (
        p_query IS NULL
        OR strpos(
             lower(COALESCE(p.text_full, p.text_preview, '')),
             lower(p_query)
           ) > 0
      )
  )
  SELECT *
  FROM joined
  ORDER BY
    CASE WHEN p_sort_order = 'asc' THEN
      CASE p_sort_column
        WHEN 'published_at'    THEN extract(epoch FROM joined.published_at)
        WHEN 'views'           THEN joined.views
        WHEN 'likes'           THEN joined.likes
        WHEN 'replies'         THEN joined.replies
        WHEN 'reposts'         THEN joined.reposts
        WHEN 'quotes'          THEN joined.quotes
        WHEN 'shares'          THEN joined.shares
        WHEN 'engagement_rate' THEN joined.engagement_rate
      END
    END ASC NULLS LAST,
    CASE WHEN p_sort_order <> 'asc' THEN
      CASE p_sort_column
        WHEN 'published_at'    THEN extract(epoch FROM joined.published_at)
        WHEN 'views'           THEN joined.views
        WHEN 'likes'           THEN joined.likes
        WHEN 'replies'         THEN joined.replies
        WHEN 'reposts'         THEN joined.reposts
        WHEN 'quotes'          THEN joined.quotes
        WHEN 'shares'          THEN joined.shares
        WHEN 'engagement_rate' THEN joined.engagement_rate
      END
    END DESC NULLS LAST,
    joined.published_at DESC
  LIMIT greatest(1, least(COALESCE(p_limit, 20), 100))
  OFFSET greatest(0, COALESCE(p_offset, 0));
$$;

-- ---------------------------------------------------------------------------
-- Windowed account overview for agents.
--
-- get_posts_overview covers all time; agents usually ask about a window
-- ("last 30 days"). Separate function because adding optional arguments to
-- the existing one would create an ambiguous overload for named-argument
-- calls in the app.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION get_posts_overview_window(
  p_user_id uuid,
  p_date_from timestamptz DEFAULT NULL,
  p_date_to timestamptz DEFAULT NULL,
  p_top_limit int DEFAULT 5
)
RETURNS TABLE (
  total_posts bigint,
  total_views bigint,
  total_interactions bigint,
  engagement_rate numeric,
  first_published_at timestamptz,
  last_published_at timestamptz,
  media_breakdown jsonb,
  top_posts jsonb
)
LANGUAGE sql STABLE
AS $$
  WITH latest_metrics AS (
    SELECT DISTINCT ON (pm.post_id)
      pm.post_id,
      pm.views,
      pm.likes,
      pm.replies,
      pm.reposts,
      pm.quotes,
      pm.shares
    FROM post_metrics pm
    INNER JOIN posts p ON p.id = pm.post_id
    WHERE p.user_id = p_user_id
    ORDER BY pm.post_id, pm.fetched_at DESC
  ),
  joined AS (
    SELECT
      p.id,
      p.media_type,
      COALESCE(p.text_full, p.text_preview) AS post_text,
      p.topic_tag,
      p.permalink,
      p.published_at,
      COALESCE(m.views, 0)   AS views,
      COALESCE(m.likes, 0)   AS likes,
      COALESCE(m.replies, 0) AS replies,
      COALESCE(m.reposts, 0) AS reposts,
      COALESCE(m.quotes, 0)  AS quotes,
      COALESCE(m.shares, 0)  AS shares,
      COALESCE(m.likes, 0) + COALESCE(m.replies, 0) + COALESCE(m.reposts, 0)
        + COALESCE(m.quotes, 0) + COALESCE(m.shares, 0) AS interactions,
      CASE WHEN COALESCE(m.views, 0) > 0
        THEN (COALESCE(m.likes, 0) + COALESCE(m.replies, 0) + COALESCE(m.reposts, 0)
              + COALESCE(m.quotes, 0) + COALESCE(m.shares, 0))::numeric
              / m.views * 100
        ELSE 0
      END AS engagement_rate
    FROM posts p
    LEFT JOIN latest_metrics m ON m.post_id = p.id
    WHERE p.user_id = p_user_id
      AND (p_date_from IS NULL OR p.published_at >= p_date_from)
      AND (p_date_to IS NULL OR p.published_at < p_date_to + interval '1 day')
  ),
  by_media AS (
    SELECT
      media_type,
      COUNT(*)::bigint AS posts,
      COALESCE(SUM(views), 0)::bigint AS views,
      CASE
        WHEN SUM(views) > 0 THEN SUM(interactions)::numeric / SUM(views) * 100
        ELSE 0
      END AS rate
    FROM joined
    GROUP BY media_type
  ),
  top AS (
    SELECT
      id,
      post_text,
      media_type,
      topic_tag,
      permalink,
      published_at,
      views,
      likes,
      replies,
      reposts,
      quotes,
      shares,
      engagement_rate
    FROM joined
    ORDER BY views DESC, published_at DESC
    LIMIT greatest(1, least(COALESCE(p_top_limit, 5), 20))
  )
  SELECT
    (SELECT COUNT(*) FROM joined)::bigint,
    (SELECT COALESCE(SUM(views), 0) FROM joined)::bigint,
    (SELECT COALESCE(SUM(interactions), 0) FROM joined)::bigint,
    (SELECT CASE WHEN COALESCE(SUM(views), 0) > 0
      THEN SUM(interactions)::numeric / SUM(views) * 100
      ELSE 0
    END FROM joined),
    (SELECT MIN(published_at) FROM joined),
    (SELECT MAX(published_at) FROM joined),
    (SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'media_type', media_type,
          'posts', posts,
          'views', views,
          'avg_views', CASE WHEN posts > 0 THEN ROUND(views::numeric / posts) ELSE 0 END,
          'engagement_rate', ROUND(rate, 2)
        )
        ORDER BY CASE media_type
          WHEN 'TEXT' THEN 1
          WHEN 'IMAGE' THEN 2
          WHEN 'VIDEO' THEN 3
          WHEN 'CAROUSEL' THEN 4
          ELSE 5
        END
      ),
      '[]'::jsonb
    ) FROM by_media),
    (SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', id,
          'post_text', post_text,
          'media_type', media_type,
          'topic_tag', topic_tag,
          'permalink', permalink,
          'published_at', published_at,
          'views', views,
          'likes', likes,
          'replies', replies,
          'reposts', reposts,
          'quotes', quotes,
          'shares', shares,
          'engagement_rate', ROUND(engagement_rate, 2)
        )
        ORDER BY views DESC, published_at DESC
      ),
      '[]'::jsonb
    ) FROM top);
$$;
