import { createHash, randomBytes } from "node:crypto";

/**
 * MCP bearer tokens.
 *
 * Format: `spool_mcp_<43 chars of base64url>` — 32 random bytes, so a token
 * has 256 bits of entropy. Only the SHA-256 hash is stored; the plaintext is
 * shown once when the token is created.
 */
export const MCP_TOKEN_PREFIX = "spool_mcp_";

const TOKEN_BODY_BYTES = 32;
const MIN_TOKEN_LENGTH = MCP_TOKEN_PREFIX.length + 20;

export function generateMcpToken(): string {
  return MCP_TOKEN_PREFIX + randomBytes(TOKEN_BODY_BYTES).toString("base64url");
}

export function hashMcpToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * A short, non-secret display hint: the prefix plus the start of the random
 * body. Enough to tell two tokens apart, useless to an attacker.
 */
export function describeMcpToken(token: string): string {
  const head = token.slice(0, MCP_TOKEN_PREFIX.length + 6);
  return `${head}…${token.slice(-4)}`;
}

export function isPlausibleMcpToken(token: string): boolean {
  if (!token.startsWith(MCP_TOKEN_PREFIX)) return false;
  if (token.length < MIN_TOKEN_LENGTH) return false;
  return /^[A-Za-z0-9_-]+$/.test(token.slice(MCP_TOKEN_PREFIX.length));
}

/**
 * Reads `Authorization: Bearer <token>`. Case-insensitive on the scheme, as
 * the HTTP spec requires. Returns null for missing or malformed headers.
 */
export function extractBearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer[ \t]+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}
