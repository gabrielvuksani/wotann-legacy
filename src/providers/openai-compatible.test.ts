import { test, expect, describe } from "bun:test";
import { openAICompatibleProvider } from "./openai-compatible";
import type { CompletionRequest } from "./types";

// The adapter always streams now, so every fake answers on the SSE wire.
function sseResponse(content: string, status = 200): Response {
  const sse = [
    `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}`,
    "data: [DONE]",
    "",
  ].join("\n\n");
  return new Response(sse, { status, headers: { "content-type": "text/event-stream" } });
}

describe("providers/openai-compatible", () => {
  test("posts to /chat/completions with auth, model, messages, and tools", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const fakeFetch = (async (url: unknown, init: unknown) => {
      capturedUrl = String(url);
      capturedInit = init as RequestInit;
      return sseResponse("ok");
    }) as unknown as typeof fetch;

    const provider = openAICompatibleProvider({ apiKey: "sk-test", model: "gpt-x", fetchImpl: fakeFetch });
    const req: CompletionRequest = {
      messages: [{ role: "user", content: "hi" }],
      tools: [{ name: "files_read", description: "d", parameters: { type: "object" } }],
    };

    expect(await provider.complete(req)).toEqual({ content: "ok", toolCalls: [] });
    expect(capturedUrl).toBe("https://api.openai.com/v1/chat/completions");

    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers["authorization"]).toBe("Bearer sk-test");

    const body = JSON.parse(String(capturedInit?.body)) as {
      model: string;
      messages: unknown[];
      tools: { function: { name: string } }[];
      tool_choice: string;
    };
    expect(body.model).toBe("gpt-x");
    expect(body.messages[0]).toEqual({ role: "user", content: "hi" });
    expect(body.tools[0]?.function.name).toBe("files_read");
    expect(body.tool_choice).toBe("auto");
  });

  test("streams live when onDelta is wired: stream:true on the wire, deltas fired", async () => {
    let body: { stream?: boolean } = {};
    const sse = [
      'data: {"choices":[{"delta":{"content":"Hi "}}]}',
      'data: {"choices":[{"delta":{"content":"there"}}]}',
      "data: [DONE]",
      "",
    ].join("\n\n");
    const fakeFetch = (async (_u: unknown, init: unknown) => {
      body = JSON.parse(String((init as RequestInit).body));
      return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;

    const provider = openAICompatibleProvider({ apiKey: "sk-test", model: "gpt-x", fetchImpl: fakeFetch });
    const chunks: string[] = [];
    const res = await provider.complete(
      { messages: [{ role: "user", content: "hi" }], tools: [] },
      { onDelta: (t) => chunks.push(t) },
    );
    expect(body.stream).toBe(true);
    expect(res.content).toBe("Hi there");
    expect(chunks).toEqual(["Hi ", "there"]);
  });

  test("the cache key reaches OpenAI as prompt_cache_key but never other gateways", async () => {
    let body: { prompt_cache_key?: string } = {};
    const fakeFetch = (async (_u: unknown, init: unknown) => {
      body = JSON.parse(String((init as RequestInit).body));
      return sseResponse("ok");
    }) as unknown as typeof fetch;
    const req: CompletionRequest = { messages: [{ role: "user", content: "hi" }], tools: [] };

    const openai = openAICompatibleProvider({ apiKey: "sk-test", model: "gpt-x", fetchImpl: fakeFetch });
    await openai.complete(req, { cacheKey: "sess-1" });
    expect(body.prompt_cache_key).toBe("sess-1");

    // NVIDIA/local gateways speak this wire too but may reject unknown fields.
    const nvidia = openAICompatibleProvider({
      apiKey: "nvapi-x",
      model: "m",
      baseUrl: "https://integrate.api.nvidia.com/v1",
      fetchImpl: fakeFetch,
    });
    await nvidia.complete(req, { cacheKey: "sess-1" });
    expect(body.prompt_cache_key).toBeUndefined();
  });

  test("a per-call model + effort override the configured model and add reasoning_effort", async () => {
    let body: { model?: string; reasoning_effort?: string } = {};
    const fakeFetch = (async (_u: unknown, init: unknown) => {
      body = JSON.parse(String((init as RequestInit).body));
      return sseResponse("x");
    }) as unknown as typeof fetch;

    const provider = openAICompatibleProvider({ apiKey: "k", model: "configured-default", fetchImpl: fakeFetch });
    await provider.complete({ messages: [], tools: [] }, { model: "gpt-5.5-codex", effort: "high" });
    expect(body.model).toBe("gpt-5.5-codex"); // the per-call model won
    expect(body.reasoning_effort).toBe("high");
  });

  test("passes image inputs through chat-completions content parts", async () => {
    let body: { messages?: unknown[] } = {};
    const fakeFetch = (async (_u: unknown, init: unknown) => {
      body = JSON.parse(String((init as RequestInit).body));
      return sseResponse("seen");
    }) as unknown as typeof fetch;

    const provider = openAICompatibleProvider({ apiKey: "k", model: "m", fetchImpl: fakeFetch });
    await provider.complete({
      messages: [
        {
          role: "user",
          content: "describe",
          images: [{ imageUrl: "data:image/jpeg;base64,abc", detail: "high" }],
        },
      ],
      tools: [],
    });
    expect(body.messages?.[0]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "describe" },
        { type: "image_url", image_url: { url: "data:image/jpeg;base64,abc", detail: "high" } },
      ],
    });
  });

  test("without an effort, no reasoning_effort is sent (the model's default)", async () => {
    let body: { model?: string; reasoning_effort?: string } = {};
    const fakeFetch = (async (_u: unknown, init: unknown) => {
      body = JSON.parse(String((init as RequestInit).body));
      return sseResponse("x");
    }) as unknown as typeof fetch;

    const provider = openAICompatibleProvider({ apiKey: "k", model: "m", fetchImpl: fakeFetch });
    await provider.complete({ messages: [], tools: [] });
    expect(body.model).toBe("m"); // falls back to the configured model
    expect(body.reasoning_effort).toBeUndefined();
  });

  test("respects a custom baseUrl and trims a trailing slash", async () => {
    let url = "";
    const fakeFetch = (async (u: unknown) => {
      url = String(u);
      return sseResponse("");
    }) as unknown as typeof fetch;

    const provider = openAICompatibleProvider({
      apiKey: "k",
      model: "m",
      baseUrl: "http://localhost:1234/v1/",
      fetchImpl: fakeFetch,
    });
    await provider.complete({ messages: [], tools: [] });
    expect(url).toBe("http://localhost:1234/v1/chat/completions");
  });

  test("throws a helpful error on a non-2xx response", async () => {
    const fakeFetch = (async () =>
      new Response("nope", { status: 401, statusText: "Unauthorized" })) as unknown as typeof fetch;
    const provider = openAICompatibleProvider({ apiKey: "bad", model: "m", fetchImpl: fakeFetch });
    await expect(provider.complete({ messages: [], tools: [] })).rejects.toThrow(/401/);
  });

  test("streams even when nobody watches: background turns ride the same wire", async () => {
    let body: { stream?: boolean } = {};
    const fakeFetch = (async (_u: unknown, init: unknown) => {
      body = JSON.parse(String((init as RequestInit).body));
      return sseResponse("quiet answer");
    }) as unknown as typeof fetch;

    const provider = openAICompatibleProvider({ apiKey: "k", model: "m", fetchImpl: fakeFetch });
    // No onDelta wired - a verification / extraction / goal call.
    const res = await provider.complete({ messages: [{ role: "user", content: "verify" }], tools: [] });
    expect(body.stream).toBe(true);
    expect(res.content).toBe("quiet answer");
  });

  test("a connection that never answers fails at the connect ceiling, not the 600s total", async () => {
    // The fake honors the abort signal the way a real socket would: it hangs until aborted.
    const fakeFetch = ((_u: unknown, init?: { signal?: AbortSignal }) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
      })) as unknown as typeof fetch;

    const provider = openAICompatibleProvider({
      apiKey: "k",
      model: "m",
      fetchImpl: fakeFetch,
      connectTimeoutMs: 25,
    });
    const started = Date.now();
    await expect(provider.complete({ messages: [], tools: [] })).rejects.toThrow(/connection timeout/);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  test("omits the tools fields when there are no tools", async () => {
    let body: { tools?: unknown; tool_choice?: unknown } = {};
    const fakeFetch = (async (_u: unknown, init: unknown) => {
      body = JSON.parse(String((init as RequestInit).body));
      return sseResponse("x");
    }) as unknown as typeof fetch;

    const provider = openAICompatibleProvider({ apiKey: "k", model: "m", fetchImpl: fakeFetch });
    await provider.complete({ messages: [], tools: [] });
    expect(body.tools).toBeUndefined();
    expect(body.tool_choice).toBeUndefined();
  });
});
