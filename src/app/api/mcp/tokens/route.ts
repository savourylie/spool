import { type NextRequest, NextResponse } from "next/server";

import { getSession } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/server";
import {
  describeMcpToken,
  generateMcpToken,
  hashMcpToken,
} from "@/lib/mcp/token";

const MAX_TOKENS_PER_USER = 20;
const MAX_NAME_LENGTH = 60;
const DEFAULT_TOKEN_NAME = "MCP client";

interface TokenListRow {
  id: string;
  name: string;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
}

function toPublicToken(row: TokenListRow) {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

export async function GET(request: NextRequest): Promise<Response> {
  const userId = getSession(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("mcp_tokens")
    .select("id, name, token_prefix, created_at, last_used_at")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("MCP token list failed:", error.message);
    return NextResponse.json({ error: "Could not list tokens" }, { status: 500 });
  }

  return NextResponse.json({ tokens: (data ?? []).map(toPublicToken) });
}

export async function POST(request: NextRequest): Promise<Response> {
  const userId = getSession(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { name?: unknown };
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  const name = (rawName || DEFAULT_TOKEN_NAME).slice(0, MAX_NAME_LENGTH);

  const supabase = createAdminClient();
  const { count, error: countError } = await supabase
    .from("mcp_tokens")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("revoked_at", null);

  if (countError) {
    console.error("MCP token count failed:", countError.message);
    return NextResponse.json({ error: "Could not create token" }, { status: 500 });
  }
  if ((count ?? 0) >= MAX_TOKENS_PER_USER) {
    return NextResponse.json(
      { error: `You can keep up to ${MAX_TOKENS_PER_USER} active tokens. Revoke one first.` },
      { status: 400 },
    );
  }

  const token = generateMcpToken();
  const { data, error } = await supabase
    .from("mcp_tokens")
    .insert({
      user_id: userId,
      name,
      token_hash: hashMcpToken(token),
      token_prefix: describeMcpToken(token),
    })
    .select("id, name, token_prefix, created_at, last_used_at")
    .single();

  if (error || !data) {
    console.error("MCP token insert failed:", error?.message);
    return NextResponse.json({ error: "Could not create token" }, { status: 500 });
  }

  // The plaintext token leaves the server exactly once, here.
  return NextResponse.json({ token, ...toPublicToken(data) }, { status: 201 });
}
