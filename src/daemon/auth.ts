import { timingSafeEqual } from "node:crypto";

export interface AuthInput {
  readonly authorization: string | null;
  readonly host: string | null;
  readonly origin: string | null;
}

export interface AuthConfig {
  /** The 32-byte hex secret required on every request, even on localhost. */
  readonly token: string;
  /** Exact `host:port` values permitted (DNS-rebinding defense). */
  readonly allowedHosts: readonly string[];
  /** Exact origins permitted; a request with no Origin is a non-browser client. */
  readonly allowedOrigins: readonly string[];
}

export type AuthResult = { readonly ok: true } | { readonly ok: false; readonly status: number; readonly reason: string };

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function parseBearer(header: string | null): string | null {
  if (header === null) return null;
  const match = /^Bearer (.+)$/.exec(header);
  return match ? (match[1] ?? null) : null;
}

/**
 * Decide whether a request may proceed. Three independent checks, each defeating
 * a different attack: token (any unauthorized caller), host allowlist (DNS
 * rebinding), origin allowlist (cross-origin browser calls). A request with no
 * Origin is treated as a native client — but it still needs the token.
 */
export function checkAuth(input: AuthInput, config: AuthConfig): AuthResult {
  const bearer = parseBearer(input.authorization);
  if (bearer === null || !safeEqual(bearer, config.token)) {
    return { ok: false, status: 401, reason: "missing or invalid token" };
  }
  if (input.host === null || !config.allowedHosts.includes(input.host)) {
    return { ok: false, status: 403, reason: `host not allowed: ${input.host ?? "(none)"}` };
  }
  if (input.origin !== null && !config.allowedOrigins.includes(input.origin)) {
    return { ok: false, status: 403, reason: `origin not allowed: ${input.origin}` };
  }
  return { ok: true };
}
