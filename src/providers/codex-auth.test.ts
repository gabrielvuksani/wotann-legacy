import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  codexCredentialsInKeyring,
  decodeJwtExp,
  isExpired,
  hasCodexSubscription,
  refreshTokens,
  loadCredentials,
} from "./codex-auth";

function b64url(obj: object): string {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}
function makeJwt(payload: object): string {
  return `${b64url({ alg: "none" })}.${b64url(payload)}.sig`;
}

const NOW = 1_800_000_000_000; // fixed ms
const now = () => NOW;
const futureToken = makeJwt({ exp: Math.floor(NOW / 1000) + 3600 });
const expiredToken = makeJwt({ exp: Math.floor(NOW / 1000) - 10 });

function authFixture(accessToken: string) {
  return {
    auth_mode: "chatgpt",
    OPENAI_API_KEY: null,
    tokens: {
      id_token: makeJwt({ sub: "u" }),
      access_token: accessToken,
      refresh_token: "refresh-123",
      account_id: "acct-uuid-0000",
    },
    last_refresh: "2026-05-31T08:30:00.000Z",
  };
}

function jsonOk(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200 });
}

describe("providers/codex-auth", () => {
  test("decodeJwtExp reads the exp claim, null on garbage", () => {
    expect(decodeJwtExp(makeJwt({ exp: 12345 }))).toBe(12345);
    expect(decodeJwtExp("not-a-jwt")).toBeNull();
    expect(decodeJwtExp(makeJwt({ sub: "x" }))).toBeNull();
  });

  test("isExpired respects the skew window; unknown exp is not expired", () => {
    expect(isExpired(expiredToken, NOW)).toBe(true);
    expect(isExpired(futureToken, NOW)).toBe(false);
    expect(isExpired(makeJwt({ exp: Math.floor(NOW / 1000) + 60 }), NOW, 300)).toBe(true); // within 5min skew
    expect(isExpired(makeJwt({ sub: "no-exp" }), NOW)).toBe(false);
  });

  describe("hasCodexSubscription", () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "agentic-codex-"));
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    test("true for a chatgpt-mode auth.json", async () => {
      const p = join(dir, "auth.json");
      await writeFile(p, JSON.stringify(authFixture(futureToken)));
      expect(hasCodexSubscription(p)).toBe(true);
    });

    test("false for api-key mode, missing, or malformed", async () => {
      const p = join(dir, "auth.json");
      await writeFile(p, JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "sk-x" }));
      expect(hasCodexSubscription(p)).toBe(false);
      expect(hasCodexSubscription(join(dir, "nope.json"))).toBe(false);
      await writeFile(p, "{ not json");
      expect(hasCodexSubscription(p)).toBe(false);
    });
  });

  test("refreshTokens posts JSON to the OAuth endpoint and returns new tokens", async () => {
    let body: { client_id?: string; grant_type?: string; refresh_token?: string } = {};
    let url = "";
    const fakeFetch = (async (u: unknown, init: unknown) => {
      url = String(u);
      body = JSON.parse(String((init as RequestInit).body));
      return jsonOk({ access_token: "new-access", refresh_token: "new-refresh" });
    }) as unknown as typeof fetch;

    const out = await refreshTokens("refresh-123", fakeFetch);
    expect(url).toBe("https://auth.openai.com/oauth/token");
    expect(body.grant_type).toBe("refresh_token");
    expect(body.client_id).toBe("app_EMoamEEZ73f0CkXaXp7hrann");
    expect(body.refresh_token).toBe("refresh-123");
    expect(out.access_token).toBe("new-access");
  });

  test("refreshTokens throws a re-login hint on failure", async () => {
    const fakeFetch = (async () => new Response("bad", { status: 401 })) as unknown as typeof fetch;
    await expect(refreshTokens("x", fakeFetch)).rejects.toThrow(/codex login/);
  });

  describe("loadCredentials", () => {
    let dir: string;
    let path: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), "agentic-codex-"));
      path = join(dir, "auth.json");
    });
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    test("returns creds without refreshing when the token is valid", async () => {
      await writeFile(path, JSON.stringify(authFixture(futureToken)));
      const fakeFetch = (() => {
        throw new Error("should not refresh");
      }) as unknown as typeof fetch;
      const creds = await loadCredentials({ authPath: path, fetchImpl: fakeFetch, now });
      expect(creds).toEqual({ accessToken: futureToken, accountId: "acct-uuid-0000" });
    });

    test("refreshes an expired token, writes back 0600, and preserves other fields", async () => {
      await writeFile(path, JSON.stringify(authFixture(expiredToken)));
      const newAccess = makeJwt({ exp: Math.floor(NOW / 1000) + 3600 });
      const fakeFetch = (async () =>
        jsonOk({ access_token: newAccess, refresh_token: "rotated" })) as unknown as typeof fetch;

      const creds = await loadCredentials({ authPath: path, fetchImpl: fakeFetch, now });
      expect(creds.accessToken).toBe(newAccess);

      const onDisk = JSON.parse(await readFile(path, "utf8")) as {
        OPENAI_API_KEY: null;
        tokens: { access_token: string; refresh_token: string };
        last_refresh: string;
      };
      expect(onDisk.tokens.access_token).toBe(newAccess);
      expect(onDisk.tokens.refresh_token).toBe("rotated");
      expect(onDisk.OPENAI_API_KEY).toBeNull(); // unrelated fields preserved
      expect(onDisk.last_refresh).toBe(new Date(NOW).toISOString());
    });

    test("force refreshes even when the token is still valid", async () => {
      await writeFile(path, JSON.stringify(authFixture(futureToken)));
      let called = false;
      const fakeFetch = (async () => {
        called = true;
        return jsonOk({ access_token: "forced" });
      }) as unknown as typeof fetch;
      const creds = await loadCredentials({ authPath: path, fetchImpl: fakeFetch, now, force: true });
      expect(called).toBe(true);
      expect(creds.accessToken).toBe("forced");
    });

    test("rejects a non-ChatGPT login", async () => {
      await writeFile(path, JSON.stringify({ auth_mode: "apikey", tokens: authFixture(futureToken).tokens }));
      await expect(loadCredentials({ authPath: path, now })).rejects.toThrow(/ChatGPT/);
    });

    test("rejects a missing file with a re-login hint", async () => {
      await expect(loadCredentials({ authPath: join(dir, "gone.json"), now })).rejects.toThrow(/codex login/);
    });
  });
});

describe("codex keyring storage detection (#57)", () => {
  test("detects keyring storage from the sibling config.toml", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-codex-keyring-"));
    const authPath = join(dir, "auth.json");
    try {
      expect(codexCredentialsInKeyring(authPath)).toBe(false); // no config.toml
      await writeFile(join(dir, "config.toml"), 'model = "gpt-5.5"\ncli_auth_credentials_store = "keyring"\n', "utf8");
      expect(codexCredentialsInKeyring(authPath)).toBe(true);
      await writeFile(join(dir, "config.toml"), 'cli_auth_credentials_store = "file"\n', "utf8");
      expect(codexCredentialsInKeyring(authPath)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
