import { createAdminClient } from "@/lib/supabase/server";
import { extractBearerToken, hashMcpToken } from "@/lib/mcp/token";
import type { McpPrincipal } from "@/lib/mcp/queries";

export interface McpAuthentication extends McpPrincipal {
  tokenId: string;
}

function touchToken(tokenId: string) {
  const supabase = createAdminClient();
  void supabase
    .from("mcp_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", tokenId)
    .then(
      ({ error }) => {
        if (error) {
          console.warn("Failed to record MCP token use:", error.message);
        }
      },
      () => {
        // A missed timestamp must never fail the request.
      },
    );
}

/**
 * Resolves `Authorization: Bearer spool_mcp_…` to the owning account.
 *
 * Only the token hash is compared, and revoked tokens never authenticate.
 * Returns null for anything else so the route can answer 401.
 */
export async function authenticateMcpRequest(
  request: Request,
): Promise<McpAuthentication | null> {
  const token = extractBearerToken(request.headers.get("authorization"));
  if (!token) return null;

  const supabase = createAdminClient();
  const { data: tokenRow, error: tokenError } = await supabase
    .from("mcp_tokens")
    .select("id, user_id, revoked_at")
    .eq("token_hash", hashMcpToken(token))
    .maybeSingle();

  if (tokenError) {
    console.error("MCP token lookup failed:", tokenError.message);
    return null;
  }
  if (!tokenRow || tokenRow.revoked_at) return null;

  const { data: user, error: userError } = await supabase
    .from("users")
    .select("id, username")
    .eq("id", tokenRow.user_id)
    .maybeSingle();

  if (userError) {
    console.error("MCP user lookup failed:", userError.message);
    return null;
  }
  if (!user) return null;

  touchToken(tokenRow.id);

  return {
    tokenId: tokenRow.id,
    userId: user.id,
    username: user.username,
  };
}
