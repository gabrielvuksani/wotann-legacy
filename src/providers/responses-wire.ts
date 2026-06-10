import { z } from "zod";
import type { Json } from "../shared/json";
import type { ImageInput, Message, ModelResponse, ToolCall, UserMessage } from "../core/types";
import { renderTextWithAttachments } from "../core/attachments";
import type { ToolSchema } from "./types";
import { formatToolOutput } from "./tool-output";

function toResponsesUserContent(message: UserMessage): Json[] {
  const text = renderTextWithAttachments(message.content, message.attachments);
  const content: Json[] = text.length > 0
    ? [{ type: "input_text", text }]
    : [];
  for (const image of message.images ?? []) {
    content.push(toResponsesImage(image));
  }
  return content.length > 0 ? content : [{ type: "input_text", text: "" }];
}

function toResponsesImage(image: ImageInput): Json {
  return {
    type: "input_image",
    image_url: image.imageUrl,
    ...(image.detail !== undefined ? { detail: image.detail } : {}),
  };
}

/**
 * Map a neutral transcript to the Responses API request fields. System messages
 * become the top-level `instructions`; everything else becomes typed `input`
 * items (message / function_call / function_call_output) - the Responses shape,
 * not chat/completions `messages`.
 */
export function toResponsesInput(messages: readonly Message[]): {
  instructions: string;
  input: Json[];
} {
  const instructions: string[] = [];
  const input: Json[] = [];
  for (const m of messages) {
    switch (m.role) {
      case "system":
        instructions.push(m.content);
        break;
      case "user":
        input.push({ type: "message", role: "user", content: toResponsesUserContent(m) });
        break;
      case "assistant":
        if (m.content.length > 0) {
          input.push({
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: m.content }],
          });
        }
        for (const tc of m.toolCalls) {
          input.push({
            type: "function_call",
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
            call_id: tc.id,
          });
        }
        break;
      case "tool":
        input.push({ type: "function_call_output", call_id: m.toolCallId, output: formatToolOutput(m) });
        break;
      default: {
        const exhaustive: never = m;
        throw new Error(`unhandled message ${JSON.stringify(exhaustive)}`);
      }
    }
  }
  return { instructions: instructions.join("\n\n"), input };
}

/** A Responses API tool: flat `type:"function"` (not nested under a `function` key). */
export function toResponsesTool(tool: ToolSchema): Json {
  return { type: "function", name: tool.name, description: tool.description, parameters: tool.parameters };
}

const eventSchema = z
  .object({
    type: z.string().optional(),
    delta: z.string().optional(),
    item: z
      .object({
        type: z.string().optional(),
        call_id: z.string().optional(),
        name: z.string().optional(),
        arguments: z.string().optional(),
        content: z.array(z.object({ type: z.string().optional(), text: z.string().optional() })).optional(),
      })
      .passthrough()
      .optional(),
    response: z
      .object({ error: z.object({ message: z.string().optional() }).passthrough().optional() })
      .passthrough()
      .optional(),
    incomplete_details: z.object({ reason: z.string().optional() }).passthrough().optional(),
  })
  .passthrough();

function parseArgs(raw: string | undefined): Json {
  if (raw === undefined || raw.trim() === "") return {};
  try {
    return JSON.parse(raw) as Json;
  } catch {
    return {};
  }
}

function messageText(content: { type?: string; text?: string }[] | undefined): string {
  if (content === undefined) return "";
  return content
    .filter((c) => c.type === "output_text" && typeof c.text === "string")
    .map((c) => c.text ?? "")
    .join("");
}

/**
 * A streaming-capable accumulator over Responses SSE event payloads: collect
 * `output_text.delta` for the answer (and fire `onDelta` live), gather
 * `function_call` items from `output_item.done`, stop at `response.completed`.
 */
interface ResponsesAccumulator {
  push(payload: string): void;
  result(): ModelResponse;
}

function createAccumulator(onDelta?: (text: string) => void): ResponsesAccumulator {
  const textParts: string[] = [];
  let messageFallback = "";
  const toolCalls: ToolCall[] = [];
  let completed = false;
  let failure: string | null = null;
  let truncated = false;

  return {
    push(payload: string): void {
      if (payload.length === 0 || payload === "[DONE]") return;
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
        case "response.output_text.delta":
          if (ev.delta !== undefined) {
            textParts.push(ev.delta);
            onDelta?.(ev.delta);
          }
          break;
        case "response.output_item.done":
          if (ev.item?.type === "function_call") {
            toolCalls.push({
              id: ev.item.call_id ?? `call_${toolCalls.length}`,
              name: ev.item.name ?? "",
              arguments: parseArgs(ev.item.arguments),
            });
          } else if (ev.item?.type === "message") {
            messageFallback += messageText(ev.item.content);
          }
          break;
        case "response.completed":
          completed = true;
          break;
        case "response.failed":
        case "response.incomplete":
          failure = ev.response?.error?.message ?? ev.incomplete_details?.reason ?? "model response failed";
          truncated = ev.type === "response.incomplete";
          break;
        default:
          break;
      }
    },
    result(): ModelResponse {
      // A truncated stream keeps the text the user already watched arrive; throwing here would
      // replace a visible partial answer with an error. A failed stream is a real error and throws.
      if (failure !== null && !(truncated && textParts.length > 0)) {
        throw new Error(`subscription model error: ${failure}`);
      }
      if (!completed && failure === null && textParts.length === 0 && toolCalls.length === 0 && messageFallback.length === 0) {
        throw new Error("subscription stream closed before response.completed with no content");
      }
      return { content: textParts.length > 0 ? textParts.join("") : messageFallback, toolCalls };
    },
  };
}

/** The SSE `data:` payload of a line, or null if it isn't a data line. */
function dataPayload(line: string): string | null {
  const trimmed = line.trimStart();
  return trimmed.startsWith("data:") ? trimmed.slice("data:".length).trim() : null;
}

/** Parse a complete SSE string into a ModelResponse, firing `onDelta` per text delta. */
export function parseResponsesStream(sse: string, onDelta?: (text: string) => void): ModelResponse {
  const acc = createAccumulator(onDelta);
  for (const line of sse.split("\n")) {
    const payload = dataPayload(line);
    if (payload !== null) acc.push(payload);
  }
  return acc.result();
}

/**
 * Consume an SSE response body INCREMENTALLY - firing `onDelta` as answer text
 * arrives (live streaming) - and return the assembled ModelResponse. Falls back
 * to buffering if the response has no readable body.
 */
export async function consumeResponsesStream(
  response: Response,
  onDelta?: (text: string) => void,
): Promise<ModelResponse> {
  const body = response.body;
  if (body === null) {
    return parseResponsesStream(await response.text(), onDelta);
  }
  const acc = createAccumulator(onDelta);
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const payload = dataPayload(buffer.slice(0, nl));
        if (payload !== null) acc.push(payload);
        buffer = buffer.slice(nl + 1);
      }
    }
    const payload = dataPayload(buffer);
    if (payload !== null) acc.push(payload);
  } finally {
    reader.releaseLock();
  }
  return acc.result();
}
