import { z } from "zod";
import type { Json } from "../shared/json";
import type { Message, ModelResponse, ToolCall } from "../core/types";
import type { ToolSchema } from "./types";

/**
 * Map a neutral transcript to the Responses API request fields. System messages
 * become the top-level `instructions`; everything else becomes typed `input`
 * items (message / function_call / function_call_output) — the Responses shape,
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
        input.push({ type: "message", role: "user", content: [{ type: "input_text", text: m.content }] });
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
        input.push({ type: "function_call_output", call_id: m.toolCallId, output: m.content });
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
 * Consume a Responses API SSE stream and assemble a single ModelResponse:
 * accumulate `output_text.delta` for the answer, collect `function_call` items
 * from `output_item.done`, stop at `response.completed`. Fails loudly on
 * `response.failed`/`incomplete` or a truncated stream.
 */
export function parseResponsesStream(sse: string): ModelResponse {
  const textParts: string[] = [];
  let messageFallback = "";
  const toolCalls: ToolCall[] = [];
  let completed = false;

  for (const line of sse.split("\n")) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice("data:".length).trim();
    if (payload.length === 0 || payload === "[DONE]") continue;

    let raw: unknown;
    try {
      raw = JSON.parse(payload);
    } catch {
      continue;
    }
    const parsed = eventSchema.safeParse(raw);
    if (!parsed.success) continue;
    const ev = parsed.data;

    switch (ev.type) {
      case "response.output_text.delta":
        if (ev.delta !== undefined) textParts.push(ev.delta);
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
      case "response.incomplete": {
        const reason = ev.response?.error?.message ?? ev.incomplete_details?.reason ?? "model response failed";
        throw new Error(`subscription model error: ${reason}`);
      }
      default:
        break;
    }
  }

  if (!completed && textParts.length === 0 && toolCalls.length === 0 && messageFallback.length === 0) {
    throw new Error("subscription stream closed before response.completed with no content");
  }
  return { content: textParts.length > 0 ? textParts.join("") : messageFallback, toolCalls };
}
