import type { ImageInput, Message } from "../core/types";
import type { Json } from "../shared/json";
import { renderTextWithAttachments } from "../core/attachments";
import type { ReasoningEffort } from "./effort";
import { formatToolOutput } from "./tool-output";
import type { ToolSchema } from "./types";

/**
 * Pure mapping between Wotann's neutral transcript and the Gemini generateContent wire. Roles are
 * `user`/`model`; the system prompt is a top-level `systemInstruction`; tool calls are
 * `functionCall` parts and results go back as `functionResponse` parts keyed by FUNCTION NAME
 * (Gemini has no call ids - the adapter synthesizes neutral ids and answers by name).
 */

function toInlinePart(image: ImageInput): Json | null {
  const dataUrl = /^data:(?<media>[^;,]+);base64,(?<data>.+)$/s.exec(image.imageUrl);
  if (dataUrl?.groups) {
    return { inlineData: { mimeType: dataUrl.groups["media"] ?? "image/png", data: dataUrl.groups["data"] ?? "" } };
  }
  return null; // remote URLs need the Files API; v0 carries only data URLs
}

export function toGeminiContents(messages: readonly Message[]): { systemInstruction: string; contents: Json[] } {
  const systemParts: string[] = [];
  const contents: Json[] = [];

  for (const message of messages) {
    switch (message.role) {
      case "system":
        systemParts.push(message.content);
        break;
      case "user": {
        const text = renderTextWithAttachments(message.content, message.attachments);
        const parts: Json[] = text.length > 0 ? [{ text }] : [];
        for (const image of message.images ?? []) {
          const part = toInlinePart(image);
          if (part !== null) parts.push(part);
        }
        contents.push({ role: "user", parts: parts.length > 0 ? parts : [{ text: "" }] });
        break;
      }
      case "assistant": {
        const parts: Json[] = [];
        if (message.content.length > 0) parts.push({ text: message.content });
        for (const call of message.toolCalls) {
          parts.push({ functionCall: { name: call.name, args: call.arguments } });
        }
        if (parts.length > 0) contents.push({ role: "model", parts });
        break;
      }
      case "tool": {
        const part: Json = {
          functionResponse: { name: message.toolName, response: { output: formatToolOutput(message) } },
        };
        const prior = contents[contents.length - 1] as { role?: string; parts?: Json[] } | undefined;
        if (prior?.role === "user" && Array.isArray(prior.parts) && (prior.parts[0] as { functionResponse?: unknown })?.functionResponse !== undefined) {
          prior.parts.push(part);
        } else {
          contents.push({ role: "user", parts: [part] });
        }
        break;
      }
      default: {
        const exhaustive: never = message;
        throw new Error(`unhandled message ${JSON.stringify(exhaustive)}`);
      }
    }
  }

  return { systemInstruction: systemParts.join("\n\n"), contents };
}

/** JSON-Schema keywords Gemini's function declarations reject; dropped recursively. */
const UNSUPPORTED_SCHEMA_KEYS = new Set(["additionalProperties", "$schema", "patternProperties", "examples"]);

export function scrubGeminiSchema(schema: Json): Json {
  if (Array.isArray(schema)) return schema.map(scrubGeminiSchema);
  if (typeof schema !== "object" || schema === null) return schema;
  const out: Record<string, Json> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED_SCHEMA_KEYS.has(key)) continue;
    out[key] = scrubGeminiSchema(value as Json);
  }
  return out;
}

export function toGeminiTool(tools: readonly ToolSchema[]): Json {
  return {
    functionDeclarations: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: scrubGeminiSchema(tool.parameters),
    })),
  };
}

/** Wotann's effort ladder onto Gemini's thinking levels. */
export function toGeminiThinkingLevel(effort: ReasoningEffort): string {
  return effort === "minimal" || effort === "low" ? "low" : "high";
}
