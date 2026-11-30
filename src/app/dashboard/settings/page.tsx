import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/server";
import { SESSION_COOKIE_NAME } from "@/lib/session";
import { SettingsForm } from "@/components/dashboard/settings-form";
import { McpAccess, type McpTokenView } from "@/components/dashboard/mcp-access";
import type { LLMProvider } from "@/lib/llm-provider";

export const metadata: Metadata = { title: "Settings — Spool" };

export default async function SettingsPage() {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const session = cookieStore.get(SESSION_COOKIE_NAME);
  if (!session) redirect("/");

  const userId = session.value;
  const supabase = createAdminClient();

  // Build the MCP endpoint from the request host so the copy button hands over
  // a URL the agent can actually reach.
  const host =
    headerStore.get("x-forwarded-host")?.split(",")[0]?.trim() ??
    headerStore.get("host");
  const proto =
    headerStore.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
    (process.env.NODE_ENV === "production" ? "https" : "http");
  const origin = host ? `${proto}://${host}` : "";

  const [{ data: user }, { data: tokenRows }] = await Promise.all([
    supabase
      .from("users")
      .select("llm_provider, llm_api_key_encrypted, llm_base_url, llm_model")
      .eq("id", userId)
      .single(),
    supabase
      .from("mcp_tokens")
      .select("id, name, token_prefix, created_at, last_used_at")
      .eq("user_id", userId)
      .is("revoked_at", null)
      .order("created_at", { ascending: false }),
  ]);

  const tokens: McpTokenView[] = (tokenRows ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  }));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-heading text-2xl font-medium">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage your AI provider, API key, and agent access.
        </p>
      </div>

      <SettingsForm
        initialProvider={(user?.llm_provider as LLMProvider | null) ?? null}
        initialHasKey={!!user?.llm_api_key_encrypted}
        initialBaseUrl={user?.llm_base_url ?? ""}
        initialModel={user?.llm_model ?? ""}
      />

      <div className="border-t border-border pt-8">
        <McpAccess initialTokens={tokens} endpointOrigin={origin} />
      </div>
    </div>
  );
}
