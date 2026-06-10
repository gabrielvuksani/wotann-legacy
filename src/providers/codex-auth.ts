import { chmod, readFile, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";

/**
 * Reuse the OpenAI Codex CLI's cached ChatGPT-subscription credentials so model
 * calls bill to the user's ChatGPT plan (no API key). Verified against
 * openai/codex (codex-cli 0.131.0): tokens live in ~/.codex/auth.json under
 * `tokens`, the access_token is a JWT, refresh is a JSON POST to the OAuth
 * endpoint with a fixed client_id, and refreshed tokens are written back 0600.
 *
 * Personal use of your own subscription is tolerated; account pooling is a grey
 * area and this backend is undocumented and may change. Never log these values.
 */

export const CODEX_REFRESH_URL = "https://auth.openai.com/oauth/token";
export const CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
export const REFRESH_SKEW_SECONDS = 300; // refresh proactively if exp within 5 min

export function defaultCodexAuthPath(): string {
  return join(homedir(), ".codex", "auth.json");
}

export interface CodexCredentials {
  readonly accessToken: string;
  readonly accountId: string;
}

const tokensSchema = z
  .object({
    access_token: z.string().min(1),
    account_id: z.string().min(1),
    refresh_token: z.string().min(1),
    id_token: z.string().optional(),
  })
  .passthrough();

const authFileSchema = z
  .object({
    auth_mode: z.string().optional(),
    tokens: tokensSchema,
  })
  .passthrough();

type Tokens = z.infer<typeof tokensSchema>;

/** Decode a JWT's `exp` claim (seconds) without verifying the signature. */
export function decodeJwtExp(jwt: string): number | null {
  const segment = jwt.split(".")[1];
  if (segment === undefined) return null;
  try {
    const payload = JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as {
      exp?: unknown;
    };
    return typeof payload.exp === "number" ? payload.exp : null;
  } catch {
    return null;
  }
}

/** True if the access token expires within the skew window. Unknown exp -> false (rely on 401). */
export function isExpired(accessToken: string, nowMs: number, skewSeconds = REFRESH_SKEW_SECONDS): boolean {
  const exp = decodeJwtExp(accessToken);
  if (exp === null) return false;
  return exp * 1000 <= nowMs + skewSeconds * 1000;
}

/**
 * Whether the codex CLI is configured to keep credentials in the OS keyring instead of auth.json
 * (`cli_auth_credentials_store = "keyring"` in the sibling config.toml). Wotann cannot read the
 * keyring, so a signed-in user would otherwise look signed-out with no explanation (#57).
 */
export function codexCredentialsInKeyring(authPath: string): boolean {
  try {
    const configPath = join(dirname(authPath), "config.toml");
    if (!existsSync(configPath)) return false;
    const raw = readFileSync(configPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const match = /^\s*cli_auth_credentials_store\s*=\s*"?([A-Za-z]+)"?/.exec(line);
      if (match) return match[1]?.toLowerCase() === "keyring";
    }
    return false;
  } catch {
    return false;
  }
}

/** Sync, defensive check used by config to prefer the subscription when present. */
export function hasCodexSubscription(path: string): boolean {
  try {
    if (!existsSync(path)) return false;
    const raw = JSON.parse(readFileSync(path, "utf8")) as {
      auth_mode?: unknown;
      tokens?: { access_token?: unknown };
    };
    return raw.auth_mode === "chatgpt" && typeof raw.tokens?.access_token === "string";
  } catch {
    return false;
  }
}

const refreshResultSchema = z.object({
  access_token: z.string().optional(),
  id_token: z.string().optional(),
  refresh_token: z.string().optional(),
});

export async function refreshTokens(
  refreshToken: string,
  fetchImpl: typeof fetch,
): Promise<z.infer<typeof refreshResultSchema>> {
  const res = await fetchImpl(CODEX_REFRESH_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_id: CODEX_CLIENT_ID,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  });
  if (!res.ok) {
    throw new Error(
      `Codex token refresh failed (${res.status}). Your ChatGPT login may have expired - run \`codex login\` again.`,
    );
  }
  return refreshResultSchema.parse(await res.json());
}

async function writeBackTokens(
  path: string,
  raw: Record<string, unknown>,
  tokens: Tokens,
  nowIso: string,
): Promise<void> {
  const next = { ...raw, tokens, last_refresh: nowIso };
  await writeFile(path, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
  await chmod(path, 0o600).catch(() => {});
}

export interface LoadCredentialsOptions {
  readonly authPath: string;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => number;
  /** Force a refresh regardless of expiry (used after a 401). */
  readonly force?: boolean;
}

/**
 * Read the Codex credentials, refreshing (and writing back) if the access token
 * is expired or `force` is set. Throws clearly if the file isn't a ChatGPT login.
 */
export async function loadCredentials(opts: LoadCredentialsOptions): Promise<CodexCredentials> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => Date.now());

  let rawObj: unknown;
  try {
    rawObj = JSON.parse(await readFile(opts.authPath, "utf8"));
  } catch {
    throw new Error(`could not read Codex credentials at ${opts.authPath} - run \`codex login\` first.`);
  }
  const parsed = authFileSchema.safeParse(rawObj);
  if (!parsed.success) {
    throw new Error(`Codex credentials at ${opts.authPath} are malformed: ${parsed.error.message}`);
  }
  if (parsed.data.auth_mode !== undefined && parsed.data.auth_mode !== "chatgpt") {
    throw new Error(
      `Codex is not in ChatGPT-subscription mode (auth_mode=${parsed.data.auth_mode}). Run \`codex login\` with ChatGPT.`,
    );
  }

  const tokens = parsed.data.tokens;
  if (!opts.force && !isExpired(tokens.access_token, now())) {
    return { accessToken: tokens.access_token, accountId: tokens.account_id };
  }

  const refreshed = await refreshTokens(tokens.refresh_token, fetchImpl);
  const merged: Tokens = {
    ...tokens,
    access_token: refreshed.access_token ?? tokens.access_token,
    id_token: refreshed.id_token ?? tokens.id_token,
    refresh_token: refreshed.refresh_token ?? tokens.refresh_token,
  };
  await writeBackTokens(opts.authPath, parsed.data, merged, new Date(now()).toISOString());
  return { accessToken: merged.access_token, accountId: merged.account_id };
}
