import { z } from "zod";

import type { ModelResponse, ToolCall } from "../core/types";
import type { Json } from "../shared/json";

/**
 * The chat-completions STREAMING wire: `data: {chunk}` SSE lines ending in `data: [DONE]`. Text
 * arrives as `choices[0].delta.content`; tool calls arrive as fragments keyed by `index`, with the
 * arguments JSON split across chunks. The sibling of `responses-wire.ts` for the OpenAI-compatible
 * path, so an API-key user gets the same live answer streaming as a subscription user.
 */
const chunkSchema = z.object({
  error: z.object({ message: z.string().optional() }).optional(),
  choices: z
    .array(
      z.object({
        delta: z
          .object({
            content: z.string().nullable().optional(),
            tool_calls: z
              .array(
                z.object({
                  index: z.number().int().optional(),
                  id: z.string().optional(),
                  function: z
                    .object({
                      name: z.string().optional(),
                      arguments: z.string().optional(),
                    })
                    .optional(),
                }),
              )
              .optional(),
          })
          .optional(),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .optional(),
});

function parseArguments(raw: string): Json {
  if (raw.trim() === "") return {};
  try {
    return JSON.parse(raw) as Json;
  } catch {
    return {}; // tolerate a model emitting malformed arguments
  }
}

interface ToolCallDraft {
  id?: string;
  name: string;
  argumentsText: string;
}

function createAccumulator(onDelta?: (text: string) => void) {
  const textParts: string[] = [];
  const drafts = new Map<number, ToolCallDraft>();
  let done = false;
  let failure: string | null = null;

  return {
    push(payload: string): void {
      if (payload === "[DONE]") {
        done = true;
        return;
      }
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
      const delta = parsed.data.choices?.[0]?.delta;
      if (typeof delta?.content === "string" && delta.content.length > 0) {
        textParts.push(delta.content);
        onDelta?.(delta.content);
      }
      for (const fragment of delta?.tool_calls ?? []) {
        const index = fragment.index ?? 0;
        const draft = drafts.get(index) ?? { name: "", argumentsText: "" };
        if (fragment.id !== undefined) draft.id = fragment.id;
        draft.name += fragment.function?.name ?? "";
        draft.argumentsText += fragment.function?.arguments ?? "";
        drafts.set(index, draft);
      }
    },
    result(): ModelResponse {
      if (failure !== null) throw new Error(`model stream error: ${failure}`);
      const toolCalls: ToolCall[] = [...drafts.entries()]
        .sort(([a], [b]) => a - b)
        .map(([index, draft]) => ({
          id: draft.id ?? `call_${index}`,
          name: draft.name,
          arguments: parseArguments(draft.argumentsText),
        }));
      if (!done && textParts.length === 0 && toolCalls.length === 0) {
        throw new Error("model stream closed before [DONE] with no content");
      }
      return { content: textParts.join(""), toolCalls };
    },
  };
}

/** The SSE `data:` payload of a line, or null if it isn't a data line. */
function dataPayload(line: string): string | null {
  const trimmed = line.trimStart();
  return trimmed.startsWith("data:") ? trimmed.slice("data:".length).trim() : null;
}

/** Parse a complete chat-completions SSE string, firing `onDelta` per text delta. */
export function parseChatStream(sse: string, onDelta?: (text: string) => void): ModelResponse {
  const acc = createAccumulator(onDelta);
  for (const line of sse.split("\n")) {
    const payload = dataPayload(line);
    if (payload !== null) acc.push(payload);
  }
  return acc.result();
}

/**
 * Consume a chat-completions SSE body INCREMENTALLY - firing `onDelta` as answer text arrives -
 * and return the assembled ModelResponse. Falls back to buffering when the body is not readable.
 */
export async function consumeChatStream(
  response: Response,
  onDelta?: (text: string) => void,
): Promise<ModelResponse> {
  const body = response.body;
  if (body === null) {
    return parseChatStream(await response.text(), onDelta);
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
