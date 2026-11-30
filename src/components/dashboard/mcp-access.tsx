"use client";

import { useState } from "react";
import {
  Check,
  Copy,
  Plugs,
  Trash,
  Warning,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface McpTokenView {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface McpAccessProps {
  initialTokens: McpTokenView[];
  endpointOrigin: string;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Local agents run on Node, which does not trust the mkcert CA behind the
 * `https://spool.localhost` dashboard. Point them at the plain-HTTP loopback
 * origin instead; deployed origins keep HTTPS.
 */
function agentEndpoint(origin: string): string {
  if (!origin) return "/api/mcp";
  try {
    const url = new URL(origin);
    if (url.hostname === "localhost" || url.hostname.endsWith(".localhost")) {
      url.protocol = "http:";
    }
    return `${url.origin}/api/mcp`;
  } catch {
    return "/api/mcp";
  }
}

export function McpAccess({ initialTokens, endpointOrigin }: McpAccessProps) {
  const [tokens, setTokens] = useState<McpTokenView[]>(initialTokens);
  const [name, setName] = useState("MausBot");
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copied, setCopied] = useState<"token" | "endpoint" | null>(null);
  const [status, setStatus] = useState<"idle" | "creating" | "revoking">("idle");
  const [errorMessage, setErrorMessage] = useState("");

  const endpoint = agentEndpoint(endpointOrigin);
  const dashboardUrl = endpointOrigin || null;

  async function copyText(text: string, which: "token" | "endpoint") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setErrorMessage("Could not copy. Select the text and copy it manually.");
    }
  }

  async function handleCreate() {
    setStatus("creating");
    setErrorMessage("");
    setNewToken(null);

    try {
      const res = await fetch("/api/mcp/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();

      if (!res.ok) {
        setStatus("idle");
        setErrorMessage(data.error ?? "Could not create the token.");
        return;
      }

      setNewToken(data.token as string);
      setTokens((current) => [
        {
          id: data.id,
          name: data.name,
          tokenPrefix: data.tokenPrefix,
          createdAt: data.createdAt,
          lastUsedAt: data.lastUsedAt,
        },
        ...current,
      ]);
      setStatus("idle");
    } catch {
      setStatus("idle");
      setErrorMessage("Network error. Please try again.");
    }
  }

  async function handleRevoke(token: McpTokenView) {
    if (!window.confirm(`Revoke "${token.name}"? Any agent using it stops working immediately.`)) {
      return;
    }

    setStatus("revoking");
    setErrorMessage("");

    try {
      const res = await fetch(`/api/mcp/tokens/${token.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setStatus("idle");
        setErrorMessage(data.error ?? "Could not revoke the token.");
        return;
      }

      setTokens((current) => current.filter((item) => item.id !== token.id));
      setStatus("idle");
    } catch {
      setStatus("idle");
      setErrorMessage("Network error. Please try again.");
    }
  }

  return (
    <div className="max-w-lg space-y-6">
      <div>
        <h2 className="font-heading text-xl font-medium">MCP Access</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Let an AI agent read your posts, metrics, and brand voice through the
          Model Context Protocol. Access is read-only.
        </p>
      </div>

      {/* Endpoint */}
      <div className="space-y-2">
        <label className="text-xs font-bold uppercase tracking-wide text-foreground">
          Server URL
        </label>
        <div className="flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-muted/30 px-4 py-3">
          <code className="min-w-0 flex-1 truncate text-sm">{endpoint}</code>
          <button
            type="button"
            onClick={() => copyText(endpoint, "endpoint")}
            className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
            aria-label="Copy server URL"
          >
            {copied === "endpoint" ? (
              <Check weight="bold" className="size-4 text-green-600" />
            ) : (
              <Copy weight="duotone" className="size-4" />
            )}
          </button>
        </div>
        <p className="text-xs text-muted-foreground">
          Add this as a remote MCP server (Streamable HTTP) with the header{" "}
          <code className="text-foreground">Authorization: Bearer &lt;token&gt;</code>.
          In MausBot: Plugins → MCP servers → Add server → Connect to a URL.
        </p>
        {dashboardUrl?.startsWith("https://") &&
          !endpoint.startsWith("https://") && (
            <p className="text-xs text-muted-foreground">
              The dashboard runs at {dashboardUrl}. Agents use the plain HTTP
              URL above because Node does not trust the local mkcert CA by
              default; the token only travels over loopback.
            </p>
          )}
      </div>

      {/* Freshly created token */}
      {newToken && (
        <div className="space-y-2 rounded-[var(--radius-md)] border border-green-500/30 bg-green-500/5 px-4 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-green-700 dark:text-green-400">
            <Plugs weight="fill" className="size-4 shrink-0" />
            Token created — copy it now
          </div>
          <p className="text-xs text-muted-foreground">
            This is the only time the token is shown. If you lose it, revoke it
            and create another.
          </p>
          <div className="flex items-center gap-2 rounded-[var(--radius-sm)] border border-border bg-background px-3 py-2">
            <code className="min-w-0 flex-1 break-all text-xs">{newToken}</code>
            <button
              type="button"
              onClick={() => copyText(newToken, "token")}
              className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
              aria-label="Copy token"
            >
              {copied === "token" ? (
                <Check weight="bold" className="size-4 text-green-600" />
              ) : (
                <Copy weight="duotone" className="size-4" />
              )}
            </button>
          </div>
        </div>
      )}

      {/* Existing tokens */}
      <div className="space-y-2">
        <label className="text-xs font-bold uppercase tracking-wide text-foreground">
          Tokens
        </label>

        {tokens.length === 0 ? (
          <div className="rounded-[var(--radius-md)] border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No tokens yet. Create one to connect an agent.
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-[var(--radius-md)] border border-border">
            {tokens.map((token) => (
              <div
                key={token.id}
                className="flex items-center gap-3 px-4 py-3"
              >
                <Plugs weight="duotone" className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{token.name}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    <code>{token.tokenPrefix}</code> · created{" "}
                    {formatDate(token.createdAt)} ·{" "}
                    {token.lastUsedAt
                      ? `last used ${formatDate(token.lastUsedAt)}`
                      : "never used"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRevoke(token)}
                  disabled={status === "revoking"}
                  className="shrink-0 text-muted-foreground transition-colors hover:text-destructive disabled:opacity-50"
                  aria-label={`Revoke ${token.name}`}
                >
                  <Trash weight="duotone" className="size-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create */}
      <div className="space-y-2">
        <label
          htmlFor="mcp-token-name"
          className="text-xs font-bold uppercase tracking-wide text-foreground"
        >
          New token
        </label>
        <div className="flex gap-2">
          <Input
            id="mcp-token-name"
            type="text"
            value={name}
            maxLength={60}
            placeholder="MausBot"
            onChange={(event) => {
              setName(event.target.value);
              setErrorMessage("");
            }}
          />
          <Button
            type="button"
            onClick={handleCreate}
            disabled={status === "creating"}
          >
            {status === "creating" ? "Creating…" : "Create token"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Name it after the agent that will use it, so revoking one agent never
          breaks another.
        </p>
      </div>

      {errorMessage && (
        <div className="flex items-center gap-2 rounded-[var(--radius-md)] border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <Warning weight="fill" className="size-4 shrink-0" />
          {errorMessage}
        </div>
      )}
    </div>
  );
}
