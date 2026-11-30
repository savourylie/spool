# MCP server for agents

Spool ships a read-only [Model Context Protocol](https://modelcontextprotocol.io)
server. An AI agent can read the account owner's past Threads posts, their
latest metrics, follower growth, and brand voice — without a browser session.

The endpoint is `POST /api/mcp` (Streamable HTTP, stateless). It is part of the
normal Next.js app, so it is available wherever Spool is deployed:

- Local dashboard and OAuth: `https://spool.localhost`
- Local agent endpoint: `http://spool.localhost/api/mcp`
- Local (no Caddy): `http://localhost:3400/api/mcp`
- Deployed: `https://<your-spool-domain>/api/mcp`

Locally, use the plain HTTP URL for agents. The dashboard and Threads OAuth run
behind Caddy with a locally trusted mkcert certificate, but Node-based MCP
clients use their own CA bundle and reject that certificate. The token only
travels over loopback.

## 1. Create a token

1. Open **Settings → MCP Access**.
2. Name the token after the agent that will use it (for example `MausBot`).
3. Click **Create token** and copy the value immediately. Spool stores only a
   SHA-256 hash; the token is never shown again.
4. Revoke a token from the same section. Agents using it stop working on their
   next request.

Tokens are per user and strictly read-only. A token can only see posts that
belong to the account that created it.

## 2. Connect MausBot

In OpenMausBot:

1. Open **Plugins → MCP servers → Add server**.
2. Choose **Connect to a URL**.
3. URL: your endpoint, e.g. `http://spool.localhost/api/mcp`.
4. Add a header row:
   - Name: `Authorization`
   - Value: `Bearer spool_mcp_…` (the token from step 1)
5. Save. OpenMausBot tests the connection and lists the six tools. Turn the
   server on for the bots that should read your Spool data.

The same URL and header work in any MCP client that supports Streamable HTTP
with a bearer token (Claude, Cursor, custom agents).

## 3. Tools

| Tool | What it returns |
| --- | --- |
| `spool_get_overview` | Totals (posts, views, interactions, engagement rate), posting cadence, per-media-type breakdown, and the best posts in a date window. |
| `spool_list_posts` | Posts with full text, permalink, topic tag, media type, link, and latest metrics. Sort and page. |
| `spool_search_posts` | Case-insensitive substring search over post text (English and Chinese), with the same fields and sorting as `spool_list_posts`. |
| `spool_get_post` | One post in full: text, media, link, latest metrics, recent metric snapshots, and the most recent replies. Look up by Spool id, Threads media id, or permalink. |
| `spool_get_growth` | Daily follower counts (and any recorded daily views) for the last 7–365 days. |
| `spool_get_brand_voice` | The 11-dimension writing-style profile extracted from the account's posts, with example excerpts. |

### Parameters that behave the same everywhere

- **Dates** — `since` / `until` accept `YYYY-MM-DD` or ISO 8601. `until` is
  inclusive; a timestamp is truncated to its calendar day.
- **Paging** — `limit` is capped at 100 posts. `offset` walks pages;
  `pagination.hasMore` says whether another page exists.
- **Sorting** — `sort` is one of `published_at`, `views`, `likes`, `replies`,
  `reposts`, `quotes`, `shares`, `engagement_rate`; `order` is `asc` or `desc`.
- **Engagement rate** — `engagementRatePercent` is
  `(likes + replies + reposts + quotes + shares) / views × 100`.

### Data notes

- Metrics are the **latest snapshot** Spool has for each post. Spool refreshes
  recent posts more often than old ones, so an old post's numbers can lag.
- `spool_get_post.metricHistory` is newest-first (up to 10 snapshots), useful
  for velocity questions ("how fast did it grow?").
- Replies are only present when Spool has fetched them for that post; `total`
  is the number of replies stored, not necessarily every Threads reply.
- `spool_get_growth` has gaps on days with no snapshot. A missing date is not
  zero followers.
- `spool_search_posts` is literal substring matching, not semantic search.

## Security

- Only `Authorization: Bearer <token>` authenticates. Missing, malformed, or
  revoked tokens get `401` with `WWW-Authenticate: Bearer`.
- Tokens are stored as SHA-256 hashes; the plaintext exists only in the create
  response.
- Every request is scoped to the token owner's `user_id`; there is no shared or
  cross-account read path.
- The tools are read-only: no post creation, deletion, publishing, or settings
  changes are exposed.
- `last_used_at` is updated when a token authenticates, so Settings shows which
  agents are active.

## Quick check with curl

```bash
TOKEN="spool_mcp_…"
curl -sS http://spool.localhost/api/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
```

A successful initialize returns `serverInfo.name: "spool"` and the six tools
are available via `tools/list`.
