import { test, expect, describe } from "bun:test";
import { openAICompatibleProvider } from "./openai-compatible";
import type { CompletionRequest } from "./types";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("providers/openai-compatible", () => {
  test("posts to /chat/completions with auth, model, messages, and tools", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const fakeFetch = (async (url: unknown, init: unknown) => {
      capturedUrl = String(url);
      capturedInit = init as RequestInit;
      return jsonResponse({ choices: [{ message: { content: "ok" } }] });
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

  test("a per-call model + effort override the configured model and add reasoning_effort", async () => {
    let body: { model?: string; reasoning_effort?: string } = {};
    const fakeFetch = (async (_u: unknown, init: unknown) => {
      body = JSON.parse(String((init as RequestInit).body));
      return jsonResponse({ choices: [{ message: { content: "x" } }] });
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
      return jsonResponse({ choices: [{ message: { content: "seen" } }] });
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
      return jsonResponse({ choices: [{ message: { content: "x" } }] });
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
      return jsonResponse({ choices: [{ message: { content: "" } }] });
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

  test("omits the tools fields when there are no tools", async () => {
    let body: { tools?: unknown; tool_choice?: unknown } = {};
    const fakeFetch = (async (_u: unknown, init: unknown) => {
      body = JSON.parse(String((init as RequestInit).body));
      return jsonResponse({ choices: [{ message: { content: "x" } }] });
    }) as unknown as typeof fetch;

    const provider = openAICompatibleProvider({ apiKey: "k", model: "m", fetchImpl: fakeFetch });
    await provider.complete({ messages: [], tools: [] });
    expect(body.tools).toBeUndefined();
    expect(body.tool_choice).toBeUndefined();
  });
});
