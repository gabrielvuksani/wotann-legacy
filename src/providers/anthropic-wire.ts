import type { ImageInput, Message } from "../core/types";
import type { Json } from "../shared/json";
import { renderTextWithAttachments } from "../core/attachments";
import type { ReasoningEffort } from "./effort";
import { formatToolOutput } from "./tool-output";
import type { ToolSchema } from "./types";

/**
 * Pure mapping between Wotann's neutral transcript and the Anthropic Messages wire
 * (POST /v1/messages, anthropic-version 2023-06-01). The system prompt is a top-level field,
 * assistant tool calls are `tool_use` content blocks, and tool results go back as `tool_result`
 * blocks inside a user turn - consecutive tool results must share ONE user turn because the API
 * requires alternating roles.
 */

function toImageBlock(image: ImageInput): Json {
  const dataUrl = /^data:(?<media>[^;,]+);base64,(?<data>.+)$/s.exec(image.imageUrl);
  if (dataUrl?.groups) {
    return {
      type: "image",
      source: { type: "base64", media_type: dataUrl.groups["media"] ?? "image/png", data: dataUrl.groups["data"] ?? "" },
    };
  }
  return { type: "image", source: { type: "url", url: image.imageUrl } };
}

/** Split the neutral transcript into the top-level system string and Anthropic message turns. */
export function toAnthropicMessages(messages: readonly Message[]): { system: string; turns: Json[] } {
  const systemParts: string[] = [];
  const turns: Json[] = [];

  const lastTurn = (): { role?: string; content?: Json[] } | undefined =>
    turns[turns.length - 1] as { role?: string; content?: Json[] } | undefined;

  for (const message of messages) {
    switch (message.role) {
      case "system":
        systemParts.push(message.content);
        break;
      case "user": {
        const text = renderTextWithAttachments(message.content, message.attachments);
        const blocks: Json[] = text.length > 0 ? [{ type: "text", text }] : [];
        for (const image of message.images ?? []) blocks.push(toImageBlock(image));
        turns.push({ role: "user", content: blocks.length > 0 ? blocks : [{ type: "text", text: "" }] });
        break;
      }
      case "assistant": {
        const blocks: Json[] = [];
        if (message.content.length > 0) blocks.push({ type: "text", text: message.content });
        for (const call of message.toolCalls) {
          blocks.push({ type: "tool_use", id: call.id, name: call.name, input: call.arguments });
        }
        if (blocks.length > 0) turns.push({ role: "assistant", content: blocks });
        break;
      }
      case "tool": {
        const block: Json = {
          type: "tool_result",
          tool_use_id: message.toolCallId,
          content: formatToolOutput(message),
        };
        const prior = lastTurn();
        if (prior?.role === "user" && Array.isArray(prior.content) && (prior.content[0] as { type?: string })?.type === "tool_result") {
          prior.content.push(block);
        } else {
          turns.push({ role: "user", content: [block] });
        }
        break;
      }
      default: {
        const exhaustive: never = message;
        throw new Error(`unhandled message ${JSON.stringify(exhaustive)}`);
      }
    }
  }

  return { system: systemParts.join("\n\n"), turns };
}

/** Map a neutral tool schema to an Anthropic tool (input_schema, not parameters). */
export function toAnthropicTool(tool: ToolSchema): Json {
  return { name: tool.name, description: tool.description, input_schema: tool.parameters };
}

/** Models that accept adaptive thinking and the effort parameter. */
const THINKING_MODELS = /^claude-(fable-5|opus-4-[678]|sonnet-4-6)/;
/** Models that accept effort "xhigh" (Fable 5 and Opus 4.7+); others clamp to "high". */
const XHIGH_MODELS = /^claude-(fable-5|opus-4-[78])/;

export function supportsAdaptiveThinking(model: string): boolean {
  return THINKING_MODELS.test(model);
}

/** Wotann's effort ladder onto Anthropic's, clamped to what the model accepts. */
export function toAnthropicEffort(model: string, effort: ReasoningEffort): string | null {
  if (!THINKING_MODELS.test(model)) return null;
  if (effort === "minimal") return "low";
  if (effort === "xhigh" && !XHIGH_MODELS.test(model)) return "high";
  return effort;
}
