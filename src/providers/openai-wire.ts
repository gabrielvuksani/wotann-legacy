import { z } from "zod";
import type { Json } from "../shared/json";
import type { ImageInput, Message, ModelResponse, ToolCall, UserMessage } from "../core/types";
import { renderTextWithAttachments } from "../core/attachments";
import type { ToolSchema } from "./types";
import { formatToolOutput } from "./tool-output";

function toChatUserContent(message: UserMessage): Json {
  const text = renderTextWithAttachments(message.content, message.attachments);
  if ((message.images ?? []).length === 0) return text;
  const content: Json[] = text.length > 0
    ? [{ type: "text", text }]
    : [];
  for (const image of message.images ?? []) {
    content.push(toChatImage(image));
  }
  return content;
}

function toChatImage(image: ImageInput): Json {
  return {
    type: "image_url",
    image_url: {
      url: image.imageUrl,
      ...(image.detail !== undefined ? { detail: image.detail } : {}),
    },
  };
}

/** Map a neutral transcript message to an OpenAI chat-completions wire message. */
export function toWireMessage(message: Message): Json {
  switch (message.role) {
    case "system":
      return { role: "system", content: message.content };
    case "user":
      return { role: "user", content: toChatUserContent(message) };
    case "assistant": {
      const content: Json = message.content.length > 0 ? message.content : null;
      if (message.toolCalls.length === 0) {
        return { role: "assistant", content };
      }
      return {
        role: "assistant",
        content,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.arguments) },
        })),
      };
    }
    case "tool":
      return { role: "tool", tool_call_id: message.toolCallId, content: formatToolOutput(message) };
    default: {
      const exhaustive: never = message;
      throw new Error(`unhandled message ${JSON.stringify(exhaustive)}`);
    }
  }
}

/** Map a neutral tool schema to an OpenAI "function" tool. */
export function toWireTool(tool: ToolSchema): Json {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  };
}

const wireResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z
          .object({
            content: z.string().nullable().optional(),
            tool_calls: z
              .array(
                z.object({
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
      }),
    )
    .optional(),
});

function parseArguments(raw: string | undefined): Json {
  if (raw === undefined || raw.trim() === "") return {};
  try {
    return JSON.parse(raw) as Json;
  } catch {
    return {}; // tolerate a model emitting malformed arguments
  }
}

/** Validate (at the boundary) and map an OpenAI response into a neutral ModelResponse. */
export function parseWireResponse(raw: unknown): ModelResponse {
  const parsed = wireResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`malformed model response: ${parsed.error.message}`);
  }
  const message = parsed.data.choices?.[0]?.message;
  const content = typeof message?.content === "string" ? message.content : "";
  const toolCalls: ToolCall[] = (message?.tool_calls ?? []).map((call, idx) => ({
    id: call.id ?? `call_${idx}`,
    name: call.function?.name ?? "",
    arguments: parseArguments(call.function?.arguments),
  }));
  return { content, toolCalls };
}
