import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chatgptSubscriptionProvider } from "./chatgpt-subscription";
import type { CompletionRequest } from "./types";

const NOW = 1_800_000_000_000;
const now = () => NOW;

function b64url(obj: object): string {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}
function makeJwt(payload: object): string {
  return `${b64url({ alg: "none" })}.${b64url(payload)}.sig`;
}
function sse(...events: unknown[]): string {
  return events.map((e) => `data: ${JSON.stringify(e)}`).join("\n\n") + "\n\n";
}

const futureToken = makeJwt({ exp: Math.floor(NOW / 1000) + 3600 });

interface FetchHandlers {
  responses: (init: RequestInit) => Response;
  refresh?: () => Response;
}
function makeFetch(handlers: FetchHandlers): typeof fetch {
  return (async (u: unknown, init: unknown) => {
    const url = String(u);
    if (url.includes("oauth/token")) return handlers.refresh?.() ?? new Response("{}", { status: 200 });
    if (url.includes("/responses")) return handlers.responses(init as RequestInit);
    throw new Error(`unexpected url ${url}`);
  }) as unknown as typeof fetch;
}

describe("providers/chatgpt-subscription", () => {
  let dir: string;
  let authPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-sub-"));
    authPath = join(dir, "auth.json");
    await writeFile(
      authPath,
      JSON.stringify({
        auth_mode: "chatgpt",
        OPENAI_API_KEY: null,
        tokens: {
          id_token: makeJwt({ sub: "u" }),
          access_token: futureToken,
          refresh_token: "refresh-123",
          account_id: "acct-uuid-0000",
        },
        last_refresh: "2026-05-31T08:30:00.000Z",
      }),
    );
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("posts the Responses request with sub headers and maps the transcript", async () => {
    let captured: RequestInit | undefined;
    const fetchImpl = makeFetch({
      responses: (init) => {
        captured = init;
        return new Response(
          sse({ type: "response.output_text.delta", delta: "Hi there" }, { type: "response.completed", response: { id: "r" } }),
          { status: 200 },
        );
      },
    });

    const provider = chatgptSubscriptionProvider({ model: "gpt-5.5", authPath, fetchImpl, now, clientVersion: "9.9.9" });
    const req: CompletionRequest = {
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "hi" },
      ],
      tools: [{ name: "files_read", description: "d", parameters: { type: "object" } }],
    };

    expect(await provider.complete(req)).toEqual({ content: "Hi there", toolCalls: [] });

    const headers = captured?.headers as Record<string, string>;
    expect(headers["authorization"]).toBe(`Bearer ${futureToken}`);
    expect(headers["chatgpt-account-id"]).toBe("acct-uuid-0000");
    expect(headers["originator"]).toBe("codex_cli_rs");
    expect(headers["version"]).toBe("9.9.9"); // reported version is dynamic, not hardcoded
    expect(headers["user-agent"]).toContain("codex_cli_rs/9.9.9");
    expect(headers["session-id"]).toBeTruthy();
    expect(headers["thread-id"]).toBeTruthy();

    const body = JSON.parse(String(captured?.body)) as {
      model: string;
      instructions: string;
      input: unknown[];
      tools: unknown[];
      stream: boolean;
      store: boolean;
    };
    expect(body.model).toBe("gpt-5.5");
    expect(body.instructions).toBe("sys");
    expect(body.input[0]).toEqual({ type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] });
    expect(body.tools[0]).toEqual({ type: "function", name: "files_read", description: "d", parameters: { type: "object" } });
    expect(body.stream).toBe(true);
    expect(body.store).toBe(false);
  });

  test("a per-call model + effort override the configured model and add the reasoning param", async () => {
    let captured: RequestInit | undefined;
    const fetchImpl = makeFetch({
      responses: (init) => {
        captured = init;
        return new Response(
          sse({ type: "response.output_text.delta", delta: "ok" }, { type: "response.completed", response: { id: "r" } }),
          { status: 200 },
        );
      },
    });
    const provider = chatgptSubscriptionProvider({ model: "gpt-5.5", authPath, fetchImpl, now });
    await provider.complete({ messages: [{ role: "user", content: "hi" }], tools: [] }, { model: "gpt-5.5-codex", effort: "high" });

    const body = JSON.parse(String(captured?.body)) as { model: string; reasoning?: { effort?: string } };
    expect(body.model).toBe("gpt-5.5-codex"); // per-call model won over the configured default
    expect(body.reasoning?.effort).toBe("high");
  });

  test("passes image inputs through Responses input_image parts", async () => {
    let captured: RequestInit | undefined;
    const fetchImpl = makeFetch({
      responses: (init) => {
        captured = init;
        return new Response(
          sse({ type: "response.output_text.delta", delta: "seen" }, { type: "response.completed", response: { id: "r" } }),
          { status: 200 },
        );
      },
    });
    const provider = chatgptSubscriptionProvider({ model: "gpt-5.5", authPath, fetchImpl, now });
    await provider.complete({
      messages: [
        {
          role: "user",
          content: "describe",
          images: [{ imageUrl: "data:image/webp;base64,abc", detail: "low" }],
        },
      ],
      tools: [],
    });

    const body = JSON.parse(String(captured?.body)) as { input: unknown[] };
    expect(body.input[0]).toEqual({
      type: "message",
      role: "user",
      content: [
        { type: "input_text", text: "describe" },
        { type: "input_image", image_url: "data:image/webp;base64,abc", detail: "low" },
      ],
    });
  });

  test("without an effort, the reasoning param is omitted (unchanged from before)", async () => {
    let captured: RequestInit | undefined;
    const fetchImpl = makeFetch({
      responses: (init) => {
        captured = init;
        return new Response(
          sse({ type: "response.output_text.delta", delta: "ok" }, { type: "response.completed", response: { id: "r" } }),
          { status: 200 },
        );
      },
    });
    const provider = chatgptSubscriptionProvider({ model: "gpt-5.5", authPath, fetchImpl, now });
    await provider.complete({ messages: [{ role: "user", content: "hi" }], tools: [] });

    const body = JSON.parse(String(captured?.body)) as { model: string; reasoning?: unknown };
    expect(body.model).toBe("gpt-5.5"); // configured default, untouched
    expect(body.reasoning).toBeUndefined();
  });

  test("a 401 surfaces the server's reason and a re-login hint, without blindly refreshing", async () => {
    let refreshCalls = 0;
    const fetchImpl = makeFetch({
      responses: () =>
        new Response(
          JSON.stringify({ error: { code: "token_revoked", message: "invalidated oauth token" } }),
          { status: 401 },
        ),
      refresh: () => {
        refreshCalls += 1;
        return new Response(JSON.stringify({ access_token: "x" }), { status: 200 });
      },
    });
    const provider = chatgptSubscriptionProvider({ model: "gpt-5.5", authPath, fetchImpl, now });
    await expect(
      provider.complete({ messages: [{ role: "user", content: "hi" }], tools: [] }),
    ).rejects.toThrow(/token_revoked[\s\S]*codex login/);
    expect(refreshCalls).toBe(0); // a valid-but-rejected token is not refreshed
  });

  test("proactively refreshes an expired token before sending the request", async () => {
    const expired = makeJwt({ exp: Math.floor(NOW / 1000) - 10 });
    await writeFile(
      authPath,
      JSON.stringify({
        auth_mode: "chatgpt",
        tokens: {
          id_token: makeJwt({ sub: "u" }),
          access_token: expired,
          refresh_token: "r",
          account_id: "acct-uuid-0000",
        },
        last_refresh: "2026-05-31T08:30:00.000Z",
      }),
    );
    const newAccess = makeJwt({ exp: Math.floor(NOW / 1000) + 3600 });
    let usedAuth = "";
    const fetchImpl = makeFetch({
      refresh: () => new Response(JSON.stringify({ access_token: newAccess }), { status: 200 }),
      responses: (init) => {
        usedAuth = (init.headers as Record<string, string>)["authorization"] ?? "";
        return new Response(
          sse({ type: "response.output_text.delta", delta: "hi" }, { type: "response.completed", response: { id: "r" } }),
          { status: 200 },
        );
      },
    });
    const provider = chatgptSubscriptionProvider({ model: "gpt-5.5", authPath, fetchImpl, now });
    const out = await provider.complete({ messages: [{ role: "user", content: "x" }], tools: [] });
    expect(out.content).toBe("hi");
    expect(usedAuth).toBe(`Bearer ${newAccess}`); // used the proactively-refreshed token
  });

  test("surfaces a non-401 error clearly", async () => {
    const fetchImpl = makeFetch({
      responses: () => new Response("boom", { status: 500, statusText: "Server Error" }),
    });
    const provider = chatgptSubscriptionProvider({ model: "gpt-5.5", authPath, fetchImpl, now });
    await expect(provider.complete({ messages: [{ role: "user", content: "hi" }], tools: [] })).rejects.toThrow(/500/);
  });
});
