import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { authenticateMcpRequest } from "@/lib/mcp/auth";
import { createSupabaseMcpData } from "@/lib/mcp/queries";
import { createSpoolMcpServer } from "@/lib/mcp/server";

// Supabase's service-role client and the MCP SDK both need Node APIs.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function jsonRpcError(
  status: number,
  message: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32001, message },
      id: null,
    }),
    {
      status,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
        ...(status === 401
          ? { "www-authenticate": 'Bearer realm="spool-mcp"' }
          : {}),
        ...extraHeaders,
      },
    },
  );
}

function methodNotAllowed(): Response {
  return jsonRpcError(405, "Method Not Allowed", { allow: "POST" });
}

/**
 * Spool's MCP endpoint (Streamable HTTP, stateless).
 *
 * Auth is a per-user bearer token created in Settings → MCP Access. Each
 * request builds a server that can only read the token owner's own posts.
 */
export async function POST(request: Request): Promise<Response> {
  const auth = await authenticateMcpRequest(request);
  if (!auth) {
    return jsonRpcError(401, "Unauthorized");
  }

  const server = createSpoolMcpServer(auth, createSupabaseMcpData(auth));
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  return transport.handleRequest(request);
}

/**
 * Streamable HTTP uses GET for server-initiated SSE streams. This server has
 * no server-initiated messages, so there is nothing to open.
 */
export function GET(): Response {
  return methodNotAllowed();
}

export function DELETE(): Response {
  return methodNotAllowed();
}
