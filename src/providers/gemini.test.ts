import { describe, expect, test } from "bun:test";

import { geminiProvider } from "./gemini";
import { consumeGeminiStream, parseGeminiResponse, parseGeminiStream } from "./gemini-stream";
import { scrubGeminiSchema, toGeminiContents, toGeminiThinkingLevel, toGeminiTool } from "./gemini-wire";
import { ProviderAuthError } from "./errors";
import type { CompletionRequest } from "./types";

function sse(...chunks: unknown[]): string {
  return chunks.map((c) => `data: ${JSON.stringify(c)}`).join("\n\n") + "\n\n";
}

describe("providers/gemini-wire", () => {
  test("maps roles to user/model, tool calls to functionCall, results to functionResponse by name", () => {
    const { systemInstruction, contents } = toGeminiContents([
      { role: "system", content: "Be helpful." },
      { role: "user", content: "Read my notes" },
      { role: "assistant", content: "On it.", toolCalls: [{ id: "c0", name: "files_read", arguments: { path: "a.md" } }] },
      { role: "tool", toolCallId: "c0", toolName: "files_read", ok: true, content: "alpha" },
      { role: "assistant", content: "Done.", toolCalls: [] },
    ]);

    expect(systemInstruction).toBe("Be helpful.");
    expect(contents).toEqual([
      { role: "user", parts: [{ text: "Read my notes" }] },
      { role: "model", parts: [{ text: "On it." }, { functionCall: { name: "files_read", args: { path: "a.md" } } }] },
      { role: "user", parts: [{ functionResponse: { name: "files_read", response: { output: "Succeeded: alpha" } } }] },
      { role: "model", parts: [{ text: "Done." }] },
    ]);
  });

  test("scrubs schema keywords Gemini rejects, recursively", () => {
    expect(
      scrubGeminiSchema({
        type: "object",
        additionalProperties: false,
        properties: { q: { type: "string", $schema: "x" } },
      }),
    ).toEqual({ type: "object", properties: { q: { type: "string" } } });
    expect(toGeminiTool([{ name: "f", description: "d", parameters: { type: "object", additionalProperties: false } }])).toEqual({
      functionDeclarations: [{ name: "f", description: "d", parameters: { type: "object" } }],
    });
  });

  test("maps the effort ladder onto thinking levels", () => {
    expect(toGeminiThinkingLevel("minimal")).toBe("low");
    expect(toGeminiThinkingLevel("low")).toBe("low");
    expect(toGeminiThinkingLevel("high")).toBe("high");
    expect(toGeminiThinkingLevel("xhigh")).toBe("high");
  });
});

describe("providers/gemini-stream", () => {
  test("concatenates text fragments and collects function calls with synthesized ids", () => {
    const stream = sse(
      { candidates: [{ content: { parts: [{ text: "Hel" }] } }] },
      { candidates: [{ content: { parts: [{ text: "lo" }, { functionCall: { name: "files_read", args: { path: "x" } } }] } }] },
      { candidates: [{ content: { parts: [] }, finishReason: "STOP" }] },
    );
    const chunks: string[] = [];
    const res = parseGeminiStream(stream, (t) => chunks.push(t));
    expect(res.content).toBe("Hello");
    expect(chunks).toEqual(["Hel", "lo"]);
    // Ids are minted per response batch so two responses in one turn never share a "call_0";
    // the natives fold receipt steps by id and a repeat would merge two different actions.
    expect(res.toolCalls).toHaveLength(1);
    expect(res.toolCalls[0]).toMatchObject({ name: "files_read", arguments: { path: "x" } });
    expect(res.toolCalls[0]?.id).toMatch(/^call_[0-9a-f]{8}_0$/);
  });

  test("two parsed responses never reuse a synthesized call id", () => {
    const one = sse({ candidates: [{ content: { parts: [{ functionCall: { name: "a", args: {} } }] }, finishReason: "STOP" }] });
    const first = parseGeminiStream(one);
    const second = parseGeminiStream(one);
    expect(first.toolCalls[0]?.id).not.toBe(second.toolCalls[0]?.id);
  });

  test("skips thought parts and surfaces error payloads", () => {
    const ok = parseGeminiStream(sse(
      { candidates: [{ content: { parts: [{ text: "internal plan", thought: true }, { text: "answer" }] }, finishReason: "STOP" }] },
    ));
    expect(ok.content).toBe("answer");
    expect(() => parseGeminiStream(sse({ error: { message: "quota exceeded" } }))).toThrow(/quota exceeded/);
  });

  test("consumeGeminiStream reads a chunked body incrementally", async () => {
    const whole = sse(
      { candidates: [{ content: { parts: [{ text: "str" }] } }] },
      { candidates: [{ content: { parts: [{ text: "eam" }] }, finishReason: "STOP" }] },
    );
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(whole.slice(0, 30)));
        controller.enqueue(encoder.encode(whole.slice(30)));
        controller.close();
      },
    });
    const res = await consumeGeminiStream(new Response(body));
    expect(res.content).toBe("stream");
  });

  test("parses a non-streaming response", () => {
    const res = parseGeminiResponse({
      candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }],
    });
    expect(res).toEqual({ content: "ok", toolCalls: [] });
  });
});

describe("providers/gemini adapter", () => {
  const request: CompletionRequest = {
    messages: [
      { role: "system", content: "Be brief." },
      { role: "user", content: "hi" },
    ],
    tools: [{ name: "files_read", description: "d", parameters: { type: "object", additionalProperties: false } }],
  };

  test("posts to :generateContent with the key header and scrubbed tools", async () => {
    let url = "";
    let headers: Record<string, string> = {};
    let body: Record<string, unknown> = {};
    const fakeFetch = (async (u: unknown, init: unknown) => {
      url = String(u);
      headers = (init as RequestInit).headers as Record<string, string>;
      body = JSON.parse(String((init as RequestInit).body));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const provider = geminiProvider({ apiKey: "g-key", model: "gemini-3.5-flash", fetchImpl: fakeFetch });
    const res = await provider.complete(request, { effort: "high" });

    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent");
    expect(headers["x-goog-api-key"]).toBe("g-key");
    expect(body["systemInstruction"]).toEqual({ parts: [{ text: "Be brief." }] });
    expect(body["generationConfig"]).toEqual({ thinkingConfig: { thinkingLevel: "high" } });
    const tools = body["tools"] as Array<{ functionDeclarations: Array<{ parameters: unknown }> }>;
    expect(tools[0]?.functionDeclarations[0]?.parameters).toEqual({ type: "object" });
    expect(res.content).toBe("ok");
  });

  test("streams via :streamGenerateContent?alt=sse when onDelta is wired", async () => {
    let url = "";
    const stream = sse(
      { candidates: [{ content: { parts: [{ text: "Hey" }] } }] },
      { candidates: [{ content: { parts: [{ text: " there" }] }, finishReason: "STOP" }] },
    );
    const fakeFetch = (async (u: unknown) => {
      url = String(u);
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;

    const provider = geminiProvider({ apiKey: "g", model: "gemini-3.5-flash", fetchImpl: fakeFetch });
    const chunks: string[] = [];
    const res = await provider.complete(request, { onDelta: (t) => chunks.push(t) });
    expect(url).toContain(":streamGenerateContent?alt=sse");
    expect(res.content).toBe("Hey there");
    expect(chunks).toEqual(["Hey", " there"]);
  });

  test("a 403 surfaces as ProviderAuthError", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ error: { code: 403, message: "API key not valid" } }), { status: 403 })) as unknown as typeof fetch;
    const provider = geminiProvider({ apiKey: "bad", model: "gemini-3.5-flash", fetchImpl: fakeFetch });
    await expect(provider.complete(request)).rejects.toBeInstanceOf(ProviderAuthError);
  });
});
