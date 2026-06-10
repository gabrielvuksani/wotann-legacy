import { test, expect, describe } from "bun:test";
import {
  toResponsesInput,
  toResponsesTool,
  parseResponsesStream,
  consumeResponsesStream,
} from "./responses-wire";
import type { Message } from "../core/types";

function sse(...events: unknown[]): string {
  return events.map((e) => `data: ${JSON.stringify(e)}`).join("\n\n") + "\n\n";
}

describe("providers/responses-wire", () => {
  test("system messages become instructions; the rest become typed input items", () => {
    const messages: Message[] = [
      { role: "system", content: "Be helpful." },
      { role: "user", content: "find notes" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "files_search", arguments: { query: "n" } }] },
      { role: "tool", toolCallId: "c1", toolName: "files_search", content: "notes.md", ok: true },
      { role: "assistant", content: "Found it.", toolCalls: [] },
    ];
    const { instructions, input } = toResponsesInput(messages);
    expect(instructions).toBe("Be helpful.");
    expect(input).toEqual([
      { type: "message", role: "user", content: [{ type: "input_text", text: "find notes" }] },
      { type: "function_call", name: "files_search", arguments: '{"query":"n"}', call_id: "c1" },
      { type: "function_call_output", call_id: "c1", output: "Succeeded: notes.md" },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Found it." }] },
    ]);
  });

  test("maps user image inputs to Responses input_image parts", () => {
    const { input } = toResponsesInput([
      {
        role: "user",
        content: "inspect this screenshot",
        images: [{ imageUrl: "https://example.test/screen.png", detail: "original" }],
      },
    ]);
    expect(input[0]).toEqual({
      type: "message",
      role: "user",
      content: [
        { type: "input_text", text: "inspect this screenshot" },
        { type: "input_image", image_url: "https://example.test/screen.png", detail: "original" },
      ],
    });
  });

  test("maps user text file attachments to bounded Responses input_text", () => {
    const { input } = toResponsesInput([
      {
        role: "user",
        content: "summarize",
        attachments: [{ name: "notes.txt", mimeType: "text/plain", text: "buy milk" }],
      },
    ]);
    expect(input[0]).toEqual({
      type: "message",
      role: "user",
      content: [
        {
          type: "input_text",
          text: "summarize\n\nAttached files:\n\n[notes.txt | text/plain]\nbuy milk",
        },
      ],
    });
  });

  test("tools are flat function definitions", () => {
    expect(toResponsesTool({ name: "x", description: "d", parameters: { type: "object" } })).toEqual({
      type: "function",
      name: "x",
      description: "d",
      parameters: { type: "object" },
    });
  });

  test("assembles assistant text from output_text deltas", () => {
    const stream = sse(
      { type: "response.created", response: { id: "r1" } },
      { type: "response.output_text.delta", delta: "Hello " },
      { type: "response.output_text.delta", delta: "world" },
      { type: "response.completed", response: { id: "r1" } },
    );
    expect(parseResponsesStream(stream)).toEqual({ content: "Hello world", toolCalls: [] });
  });

  test("collects function calls and JSON-decodes their arguments", () => {
    const stream = sse(
      {
        type: "response.output_item.done",
        item: { type: "function_call", name: "files_read", arguments: JSON.stringify({ path: "a.md" }), call_id: "call_9" },
      },
      { type: "response.completed", response: { id: "r" } },
    );
    const out = parseResponsesStream(stream);
    expect(out.toolCalls).toEqual([{ id: "call_9", name: "files_read", arguments: { path: "a.md" } }]);
  });

  test("falls back to the final message item when there are no text deltas", () => {
    const stream = sse(
      {
        type: "response.output_item.done",
        item: { type: "message", content: [{ type: "output_text", text: "from item" }] },
      },
      { type: "response.completed", response: { id: "r" } },
    );
    expect(parseResponsesStream(stream).content).toBe("from item");
  });

  test("throws on response.failed", () => {
    const stream = sse({ type: "response.failed", response: { error: { message: "rate_limit_exceeded" } } });
    expect(() => parseResponsesStream(stream)).toThrow(/rate_limit_exceeded/);
  });

  test("throws when the stream is truncated with no content", () => {
    const stream = sse({ type: "response.created", response: { id: "r" } });
    expect(() => parseResponsesStream(stream)).toThrow(/closed before response.completed/);
  });

  test("response.incomplete keeps partial text the user already saw stream", () => {
    const stream = sse(
      { type: "response.output_text.delta", delta: "The answer is " },
      { type: "response.output_text.delta", delta: "forty-" },
      { type: "response.incomplete", incomplete_details: { reason: "max_output_tokens" } },
    );
    const res = parseResponsesStream(stream);
    expect(res.content).toBe("The answer is forty-");
    expect(res.toolCalls).toEqual([]);
  });

  test("response.incomplete with no streamed text still throws", () => {
    const stream = sse({ type: "response.incomplete", incomplete_details: { reason: "max_output_tokens" } });
    expect(() => parseResponsesStream(stream)).toThrow(/max_output_tokens/);
  });

  test("response.failed throws even after streamed deltas (retry clears the draft)", () => {
    const stream = sse(
      { type: "response.output_text.delta", delta: "partial" },
      { type: "response.failed", response: { error: { message: "server_error" } } },
    );
    expect(() => parseResponsesStream(stream)).toThrow(/server_error/);
  });

  test("parseResponsesStream fires onDelta for each text delta", () => {
    const stream = sse(
      { type: "response.output_text.delta", delta: "a" },
      { type: "response.output_text.delta", delta: "b" },
      { type: "response.completed", response: { id: "r" } },
    );
    const chunks: string[] = [];
    parseResponsesStream(stream, (t) => chunks.push(t));
    expect(chunks).toEqual(["a", "b"]);
  });

  test("consumeResponsesStream streams deltas live and returns the assembled response", async () => {
    const stream = sse(
      { type: "response.output_text.delta", delta: "Hel" },
      { type: "response.output_text.delta", delta: "lo" },
      { type: "response.completed", response: { id: "r" } },
    );
    const chunks: string[] = [];
    const res = await consumeResponsesStream(new Response(stream), (t) => chunks.push(t));
    expect(chunks).toEqual(["Hel", "lo"]);
    expect(res).toEqual({ content: "Hello", toolCalls: [] });
  });
});
