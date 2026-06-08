import { test, expect, describe } from "bun:test";
import { toWireMessage, toWireTool, parseWireResponse } from "./openai-wire";

describe("providers/openai-wire", () => {
  test("maps system, user, and tool messages", () => {
    expect(toWireMessage({ role: "system", content: "s" })).toEqual({ role: "system", content: "s" });
    expect(toWireMessage({ role: "user", content: "u" })).toEqual({ role: "user", content: "u" });
    expect(
      toWireMessage({ role: "tool", toolCallId: "c1", toolName: "t", content: "r", ok: true }),
    ).toEqual({ role: "tool", tool_call_id: "c1", content: "Succeeded: r" });
    expect(
      toWireMessage({ role: "tool", toolCallId: "c2", toolName: "t", content: "nope", ok: false }),
    ).toEqual({ role: "tool", tool_call_id: "c2", content: "Failed: nope" });
  });

  test("maps user image inputs to chat-completions content parts", () => {
    expect(
      toWireMessage({
        role: "user",
        content: "what changed?",
        images: [{ imageUrl: "data:image/png;base64,abc", detail: "original" }],
      }),
    ).toEqual({
      role: "user",
      content: [
        { type: "text", text: "what changed?" },
        { type: "image_url", image_url: { url: "data:image/png;base64,abc", detail: "original" } },
      ],
    });
  });

  test("maps user text file attachments to chat-completions text", () => {
    expect(
      toWireMessage({
        role: "user",
        content: "summarize",
        attachments: [{ name: "notes.txt", mimeType: "text/plain", text: "buy milk" }],
      }),
    ).toEqual({
      role: "user",
      content: "summarize\n\nAttached files:\n\n[notes.txt | text/plain]\nbuy milk",
    });
  });

  test("maps an assistant message with tool calls, stringifying arguments", () => {
    expect(
      toWireMessage({
        role: "assistant",
        content: "",
        toolCalls: [{ id: "c1", name: "files_read", arguments: { path: "a" } }],
      }),
    ).toEqual({
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "c1", type: "function", function: { name: "files_read", arguments: '{"path":"a"}' } },
      ],
    });
  });

  test("maps a tool schema to an OpenAI function tool", () => {
    expect(toWireTool({ name: "x", description: "d", parameters: { type: "object" } })).toEqual({
      type: "function",
      function: { name: "x", description: "d", parameters: { type: "object" } },
    });
  });

  test("parses a plain content response", () => {
    expect(parseWireResponse({ choices: [{ message: { content: "hi" } }] })).toEqual({
      content: "hi",
      toolCalls: [],
    });
  });

  test("parses tool calls and JSON-decodes their arguments", () => {
    const r = parseWireResponse({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [{ id: "c1", function: { name: "files_search", arguments: '{"query":"x"}' } }],
          },
        },
      ],
    });
    expect(r.content).toBe("");
    expect(r.toolCalls[0]).toEqual({ id: "c1", name: "files_search", arguments: { query: "x" } });
  });

  test("throws on a wholly malformed response", () => {
    expect(() => parseWireResponse("not an object")).toThrow(/malformed/);
  });

  test("defaults malformed tool-call arguments to an empty object", () => {
    const r = parseWireResponse({
      choices: [{ message: { tool_calls: [{ id: "c1", function: { name: "t", arguments: "{bad" } }] } }],
    });
    expect(r.toolCalls[0]?.arguments).toEqual({});
  });
});
