import { randomUUID } from "node:crypto";
import { z } from "zod";

import type { ModelResponse, ToolCall } from "../core/types";
import type { Json } from "../shared/json";

/**
 * The Gemini streaming wire: `streamGenerateContent?alt=sse` emits `data:` lines whose chunks each
 * carry candidate parts - text fragments to concatenate and complete `functionCall` parts (Gemini
 * does not fragment function arguments). Call ids are synthesized since the wire has none.
 */
const chunkSchema = z.object({
  error: z.object({ message: z.string().optional() }).optional(),
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(
                z.object({
                  text: z.string().optional(),
                  thought: z.boolean().optional(),
                  functionCall: z.object({ name: z.string(), args: z.unknown().optional() }).optional(),
                }),
              )
              .optional(),
          })
          .optional(),
        finishReason: z.string().nullable().optional(),
      }),
    )
    .optional(),
});

function createAccumulator(onDelta?: (text: string) => void) {
  const textParts: string[] = [];
  const toolCalls: ToolCall[] = [];
  // Gemini's wire has no call ids, so the adapter mints them. A bare positional "call_0"
  // repeats on every response of a multi-step turn, and the natives fold receipt steps by id -
  // so a per-response batch tag keeps every synthesized id unique across the whole session.
  const batch = randomUUID().slice(0, 8);
  let finished = false;
  let failure: string | null = null;

  return {
    push(payload: string): void {
      let raw: unknown;
      try {
        raw = JSON.parse(payload);
      } catch {
        return;
      }
      const parsed = chunkSchema.safeParse(raw);
      if (!parsed.success) return;
      if (parsed.data.error !== undefined) {
        failure = parsed.data.error.message ?? "model stream error";
        return;
      }
      const candidate = parsed.data.candidates?.[0];
      for (const part of candidate?.content?.parts ?? []) {
        if (part.thought === true) continue; // thought summaries are not answer text
        if (typeof part.text === "string" && part.text.length > 0) {
          textParts.push(part.text);
          onDelta?.(part.text);
        }
        if (part.functionCall !== undefined) {
          toolCalls.push({
            id: `call_${batch}_${toolCalls.length}`,
            name: part.functionCall.name,
            arguments: (part.functionCall.args ?? {}) as Json,
          });
        }
      }
      if (candidate?.finishReason != null) finished = true;
    },
    result(): ModelResponse {
      if (failure !== null) throw new Error(`gemini model error: ${failure}`);
      if (!finished && textParts.length === 0 && toolCalls.length === 0) {
        throw new Error("gemini stream closed with no content");
      }
      return { content: textParts.join(""), toolCalls };
    },
  };
}

function dataPayload(line: string): string | null {
  const trimmed = line.trimStart();
  return trimmed.startsWith("data:") ? trimmed.slice("data:".length).trim() : null;
}

/** Parse a complete Gemini SSE string, firing `onDelta` per text fragment. */
export function parseGeminiStream(sse: string, onDelta?: (text: string) => void): ModelResponse {
  const acc = createAccumulator(onDelta);
  for (const line of sse.split("\n")) {
    const payload = dataPayload(line);
    if (payload !== null) acc.push(payload);
  }
  return acc.result();
}

/** Consume a Gemini SSE body INCREMENTALLY, firing `onDelta` as answer text arrives. */
export async function consumeGeminiStream(
  response: Response,
  onDelta?: (text: string) => void,
): Promise<ModelResponse> {
  const body = response.body;
  if (body === null) {
    return parseGeminiStream(await response.text(), onDelta);
  }
  const acc = createAccumulator(onDelta);
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk as Uint8Array, { stream: true });
    for (let newline = buffer.indexOf("\n"); newline !== -1; newline = buffer.indexOf("\n")) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      const payload = dataPayload(line);
      if (payload !== null) acc.push(payload);
    }
  }
  const payload = dataPayload(buffer);
  if (payload !== null) acc.push(payload);
  return acc.result();
}

/** Validate (at the boundary) and map a non-streaming generateContent response. */
export function parseGeminiResponse(raw: unknown): ModelResponse {
  const parsed = chunkSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`malformed gemini response: ${parsed.error.message}`);
  if (parsed.data.error !== undefined) {
    throw new Error(`gemini model error: ${parsed.data.error.message ?? "unknown"}`);
  }
  const acc = createAccumulator();
  acc.push(JSON.stringify(raw));
  return acc.result();
}
