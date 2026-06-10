import { z } from "zod";

import type { ModelResponse, ToolCall } from "../core/types";
import type { Json } from "../shared/json";

/**
 * The Anthropic Messages STREAMING wire: named SSE events. Text arrives as `content_block_delta`
 * with `text_delta`; a tool call opens with `content_block_start` (id + name) and its arguments
 * stream as `input_json_delta` fragments to assemble per block index. The sibling of
 * `openai-stream.ts` and `responses-wire.ts` for the Anthropic path.
 */
const eventSchema = z.object({
  type: z.string(),
  index: z.number().int().optional(),
  content_block: z
    .object({
      type: z.string(),
      id: z.string().optional(),
      name: z.string().optional(),
      text: z.string().optional(),
      input: z.unknown().optional(),
    })
    .optional(),
  delta: z
    .object({
      type: z.string().optional(),
      text: z.string().optional(),
      partial_json: z.string().optional(),
      stop_reason: z.string().nullable().optional(),
    })
    .optional(),
  error: z.object({ type: z.string().optional(), message: z.string().optional() }).optional(),
});

function parseArguments(raw: string): Json {
  if (raw.trim() === "") return {};
  try {
    return JSON.parse(raw) as Json;
  } catch {
    return {}; // tolerate a model emitting malformed arguments
  }
}

interface BlockDraft {
  kind: "text" | "tool_use" | "other";
  id?: string;
  name?: string;
  argumentsText: string;
}

function createAccumulator(onDelta?: (text: string) => void) {
  const textParts: string[] = [];
  const blocks = new Map<number, BlockDraft>();
  let done = false;
  let failure: string | null = null;

  return {
    push(payload: string): void {
      let raw: unknown;
      try {
        raw = JSON.parse(payload);
      } catch {
        return;
      }
      const parsed = eventSchema.safeParse(raw);
      if (!parsed.success) return;
      const ev = parsed.data;
      switch (ev.type) {
        case "content_block_start": {
          const block = ev.content_block;
          const index = ev.index ?? 0;
          if (block?.type === "tool_use") {
            blocks.set(index, { kind: "tool_use", id: block.id ?? "", name: block.name ?? "", argumentsText: "" });
          } else if (block?.type === "text") {
            blocks.set(index, { kind: "text", argumentsText: "" });
            if (block.text !== undefined && block.text.length > 0) {
              textParts.push(block.text);
              onDelta?.(block.text);
            }
          } else {
            blocks.set(index, { kind: "other", argumentsText: "" }); // thinking and friends: ignored
          }
          break;
        }
        case "content_block_delta": {
          const index = ev.index ?? 0;
          const draft = blocks.get(index);
          if (ev.delta?.type === "text_delta" && typeof ev.delta.text === "string" && draft?.kind !== "other") {
            textParts.push(ev.delta.text);
            onDelta?.(ev.delta.text);
          } else if (ev.delta?.type === "input_json_delta" && draft?.kind === "tool_use") {
            draft.argumentsText += ev.delta.partial_json ?? "";
          }
          break;
        }
        case "message_stop":
          done = true;
          break;
        case "error":
          failure = ev.error?.message ?? "model stream error";
          break;
        default:
          break;
      }
    },
    result(): ModelResponse {
      if (failure !== null) throw new Error(`anthropic model error: ${failure}`);
      const toolCalls: ToolCall[] = [...blocks.entries()]
        .filter(([, draft]) => draft.kind === "tool_use")
        .sort(([a], [b]) => a - b)
        .map(([index, draft]) => ({
          id: draft.id || `call_${index}`,
          name: draft.name ?? "",
          arguments: parseArguments(draft.argumentsText),
        }));
      if (!done && textParts.length === 0 && toolCalls.length === 0) {
        throw new Error("anthropic stream closed before message_stop with no content");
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

/** Parse a complete Anthropic SSE string, firing `onDelta` per text delta. */
export function parseAnthropicStream(sse: string, onDelta?: (text: string) => void): ModelResponse {
  const acc = createAccumulator(onDelta);
  for (const line of sse.split("\n")) {
    const payload = dataPayload(line);
    if (payload !== null) acc.push(payload);
  }
  return acc.result();
}

/** Consume an Anthropic SSE body INCREMENTALLY, firing `onDelta` as answer text arrives. */
export async function consumeAnthropicStream(
  response: Response,
  onDelta?: (text: string) => void,
): Promise<ModelResponse> {
  const body = response.body;
  if (body === null) {
    return parseAnthropicStream(await response.text(), onDelta);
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

/** Validate (at the boundary) and map a non-streaming Anthropic response to a ModelResponse. */
const responseSchema = z.object({
  type: z.string().optional(),
  content: z
    .array(
      z.object({
        type: z.string(),
        text: z.string().optional(),
        id: z.string().optional(),
        name: z.string().optional(),
        input: z.unknown().optional(),
      }),
    )
    .optional(),
  error: z.object({ message: z.string().optional() }).optional(),
});

export function parseAnthropicResponse(raw: unknown): ModelResponse {
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`malformed anthropic response: ${parsed.error.message}`);
  if (parsed.data.error !== undefined) {
    throw new Error(`anthropic model error: ${parsed.data.error.message ?? "unknown"}`);
  }
  const content = (parsed.data.content ?? [])
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("");
  const toolCalls: ToolCall[] = (parsed.data.content ?? [])
    .filter((block) => block.type === "tool_use")
    .map((block, index) => ({
      id: block.id ?? `call_${index}`,
      name: block.name ?? "",
      arguments: (block.input ?? {}) as Json,
    }));
  return { content, toolCalls };
}
