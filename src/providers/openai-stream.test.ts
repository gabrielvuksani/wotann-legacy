import { describe, expect, test } from "bun:test";

import { consumeChatStream, parseChatStream } from "./openai-stream";

function sse(...payloads: unknown[]): string {
  return payloads.map((p) => `data: ${typeof p === "string" ? p : JSON.stringify(p)}`).join("\n\n") + "\n\n";
}

describe("providers/openai-stream (chat-completions SSE)", () => {
  test("assembles streamed text and fires onDelta per chunk", () => {
    const stream = sse(
      { choices: [{ delta: { content: "Hello" } }] },
      { choices: [{ delta: { content: " world" } }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
      "[DONE]",
    );
    const chunks: string[] = [];
    const res = parseChatStream(stream, (t) => chunks.push(t));
    expect(res.content).toBe("Hello world");
    expect(res.toolCalls).toEqual([]);
    expect(chunks).toEqual(["Hello", " world"]);
  });

  test("reassembles tool-call fragments split across chunks by index", () => {
    const stream = sse(
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_a", function: { name: "files_", arguments: "" } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "read", arguments: '{"pa' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"notes.md"}' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 1, id: "call_b", function: { name: "files_list", arguments: "{}" } }] } }] },
      { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
      "[DONE]",
    );
    const res = parseChatStream(stream);
    expect(res.toolCalls).toEqual([
      { id: "call_a", name: "files_read", arguments: { path: "notes.md" } },
      { id: "call_b", name: "files_list", arguments: {} },
    ]);
  });

  test("malformed tool arguments degrade to an empty object, never a throw", () => {
    const stream = sse(
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "files_read", arguments: "{broken" } }] } }] },
      "[DONE]",
    );
    expect(parseChatStream(stream).toolCalls).toEqual([{ id: "c1", name: "files_read", arguments: {} }]);
  });

  test("a mid-stream error payload throws with the provider's message", () => {
    const stream = sse({ error: { message: "insufficient_quota" } }, "[DONE]");
    expect(() => parseChatStream(stream)).toThrow(/insufficient_quota/);
  });

  test("a stream that closes empty before [DONE] throws instead of returning nothing", () => {
    expect(() => parseChatStream(sse({ choices: [{ delta: {} }] }))).toThrow(/closed before/);
  });

  test("consumeChatStream reads a real chunked body incrementally", async () => {
    const whole = sse(
      { choices: [{ delta: { content: "stream" } }] },
      { choices: [{ delta: { content: "ed" } }] },
      "[DONE]",
    );
    const encoder = new TextEncoder();
    const half = Math.floor(whole.length / 2);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(whole.slice(0, half)));
        controller.enqueue(encoder.encode(whole.slice(half)));
        controller.close();
      },
    });
    const chunks: string[] = [];
    const res = await consumeChatStream(new Response(body), (t) => chunks.push(t));
    expect(res.content).toBe("streamed");
    expect(chunks.join("")).toBe("streamed");
  });
});
