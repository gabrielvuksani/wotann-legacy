import { describe, expect, test } from "bun:test";

import { anthropicProvider } from "./anthropic";
import { consumeAnthropicStream, parseAnthropicResponse, parseAnthropicStream } from "./anthropic-stream";
import { toAnthropicEffort, toAnthropicMessages, toAnthropicTool } from "./anthropic-wire";
import { ProviderAuthError } from "./errors";
import type { CompletionRequest } from "./types";

function sse(events: ReadonlyArray<[string, unknown]>): string {
  return events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}`).join("\n\n") + "\n\n";
}

describe("providers/anthropic-wire", () => {
  test("maps the transcript: top-level system, tool_use blocks, batched tool_results", () => {
    const { system, turns } = toAnthropicMessages([
      { role: "system", content: "Be helpful." },
      { role: "user", content: "Read my notes" },
      {
        role: "assistant",
        content: "Reading them now.",
        toolCalls: [
          { id: "t1", name: "files_read", arguments: { path: "a.md" } },
          { id: "t2", name: "files_read", arguments: { path: "b.md" } },
        ],
      },
      { role: "tool", toolCallId: "t1", toolName: "files_read", ok: true, content: "alpha" },
      { role: "tool", toolCallId: "t2", toolName: "files_read", ok: false, content: "missing" },
      { role: "assistant", content: "Done.", toolCalls: [] },
    ]);

    expect(system).toBe("Be helpful.");
    expect(turns).toEqual([
      { role: "user", content: [{ type: "text", text: "Read my notes" }] },
      {
        role: "assistant",
        content: [
          { type: "text", text: "Reading them now." },
          { type: "tool_use", id: "t1", name: "files_read", input: { path: "a.md" } },
          { type: "tool_use", id: "t2", name: "files_read", input: { path: "b.md" } },
        ],
      },
      {
        // Both results share ONE user turn - the wire requires alternating roles.
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "t1", content: "Succeeded: alpha" },
          { type: "tool_result", tool_use_id: "t2", content: "Failed: missing" },
        ],
      },
      { role: "assistant", content: [{ type: "text", text: "Done." }] },
    ]);
  });

  test("maps a data-url image to a base64 source block", () => {
    const { turns } = toAnthropicMessages([
      { role: "user", content: "What is this?", images: [{ imageUrl: "data:image/png;base64,QUJD" }] },
    ]);
    expect(turns[0]).toEqual({
      role: "user",
      content: [
        { type: "text", text: "What is this?" },
        { type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } },
      ],
    });
  });

  test("tools use input_schema and efforts clamp to what the model accepts", () => {
    expect(toAnthropicTool({ name: "f", description: "d", parameters: { type: "object" } })).toEqual({
      name: "f",
      description: "d",
      input_schema: { type: "object" },
    });
    expect(toAnthropicEffort("claude-opus-4-8", "xhigh")).toBe("xhigh");
    expect(toAnthropicEffort("claude-sonnet-4-6", "xhigh")).toBe("high"); // xhigh is Fable/Opus 4.7+
    expect(toAnthropicEffort("claude-sonnet-4-6", "minimal")).toBe("low");
    expect(toAnthropicEffort("claude-haiku-4-5", "high")).toBeNull(); // effort errors on Haiku
  });
});

describe("providers/anthropic-stream", () => {
  test("assembles streamed text and a fragmented tool call", () => {
    const stream = sse([
      ["message_start", { type: "message_start", message: { id: "m1" } }],
      ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Check" } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ing." } }],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      ["content_block_start", { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t9", name: "files_read" } }],
      ["content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"pa' } }],
      ["content_block_delta", { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: 'th":"x.md"}' } }],
      ["content_block_stop", { type: "content_block_stop", index: 1 }],
      ["message_delta", { type: "message_delta", delta: { stop_reason: "tool_use" } }],
      ["message_stop", { type: "message_stop" }],
    ]);
    const chunks: string[] = [];
    const res = parseAnthropicStream(stream, (t) => chunks.push(t));
    expect(res.content).toBe("Checking.");
    expect(chunks).toEqual(["Check", "ing."]);
    expect(res.toolCalls).toEqual([{ id: "t9", name: "files_read", arguments: { path: "x.md" } }]);
  });

  test("an error event throws with the provider's message", () => {
    const stream = sse([["error", { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }]]);
    expect(() => parseAnthropicStream(stream)).toThrow(/Overloaded/);
  });

  test("consumeAnthropicStream reads a chunked body incrementally", async () => {
    const whole = sse([
      ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "live" } }],
      ["message_stop", { type: "message_stop" }],
    ]);
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(whole.slice(0, 40)));
        controller.enqueue(encoder.encode(whole.slice(40)));
        controller.close();
      },
    });
    const res = await consumeAnthropicStream(new Response(body));
    expect(res.content).toBe("live");
  });

  test("parses a non-streaming response with text and tool_use blocks", () => {
    const res = parseAnthropicResponse({
      type: "message",
      content: [
        { type: "text", text: "On it. " },
        { type: "tool_use", id: "t1", name: "files_list", input: { dir: "." } },
      ],
      stop_reason: "tool_use",
    });
    expect(res.content).toBe("On it. ");
    expect(res.toolCalls).toEqual([{ id: "t1", name: "files_list", arguments: { dir: "." } }]);
  });
});

describe("providers/anthropic adapter", () => {
  const request: CompletionRequest = {
    messages: [
      { role: "system", content: "Be brief." },
      { role: "user", content: "hi" },
    ],
    tools: [{ name: "files_read", description: "d", parameters: { type: "object" } }],
  };

  test("posts to /v1/messages with the key, version, adaptive thinking, and tools", async () => {
    let url = "";
    let headers: Record<string, string> = {};
    let body: Record<string, unknown> = {};
    const fakeFetch = (async (u: unknown, init: unknown) => {
      url = String(u);
      headers = (init as RequestInit).headers as Record<string, string>;
      body = JSON.parse(String((init as RequestInit).body));
      return new Response(JSON.stringify({ type: "message", content: [{ type: "text", text: "ok" }] }), { status: 200 });
    }) as unknown as typeof fetch;

    const provider = anthropicProvider({ apiKey: "sk-ant-test", model: "claude-sonnet-4-6", fetchImpl: fakeFetch });
    const res = await provider.complete(request, { effort: "medium" });

    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(headers["x-api-key"]).toBe("sk-ant-test");
    expect(headers["anthropic-version"]).toBe("2023-06-01");
    expect(body["model"]).toBe("claude-sonnet-4-6");
    expect(body["system"]).toBe("Be brief.");
    expect(body["thinking"]).toEqual({ type: "adaptive" });
    expect(body["output_config"]).toEqual({ effort: "medium" });
    expect((body["tools"] as Array<{ name: string }>)[0]?.name).toBe("files_read");
    expect(typeof body["max_tokens"]).toBe("number");
    expect(res.content).toBe("ok");
  });

  test("streams when onDelta is wired and fires deltas live", async () => {
    let body: Record<string, unknown> = {};
    const stream = sse([
      ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hey " } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "there" } }],
      ["message_stop", { type: "message_stop" }],
    ]);
    const fakeFetch = (async (_u: unknown, init: unknown) => {
      body = JSON.parse(String((init as RequestInit).body));
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;

    const provider = anthropicProvider({ apiKey: "k", model: "claude-opus-4-8", fetchImpl: fakeFetch });
    const chunks: string[] = [];
    const res = await provider.complete(request, { onDelta: (t) => chunks.push(t) });
    expect(body["stream"]).toBe(true);
    expect(res.content).toBe("Hey there");
    expect(chunks).toEqual(["Hey ", "there"]);
  });

  test("a 401 surfaces as ProviderAuthError so re-auth can trigger", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "bad key" } }), {
        status: 401,
      })) as unknown as typeof fetch;
    const provider = anthropicProvider({ apiKey: "bad", model: "claude-sonnet-4-6", fetchImpl: fakeFetch });
    await expect(provider.complete(request)).rejects.toBeInstanceOf(ProviderAuthError);
  });
});
