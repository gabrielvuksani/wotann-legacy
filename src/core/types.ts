import type { Json } from "../shared/json";

/** Conversation roles. Provider-neutral - adapters map these to their own formats. */
export type Role = "system" | "user" | "assistant" | "tool";

/**
 * How dangerous an action is, used by the loop to decide whether it may run
 * silently or must pause for confirmation. Trust by reversibility:
 * `safe` runs, `caution`/`destructive` ask first.
 */
export type Risk = "safe" | "caution" | "destructive";

/** A request, made by the model, to invoke a named tool with structured arguments. */
export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: Json;
}

export interface SystemMessage {
  readonly role: "system";
  readonly content: string;
}

export type ImageDetail = "low" | "high" | "original" | "auto";

export interface ImageInput {
  /** Fully qualified URL, provider file URL, or base64 data URL supplied by a future attachment store. */
  readonly imageUrl: string;
  readonly detail?: ImageDetail;
}

export interface TextAttachment {
  readonly name: string;
  readonly mimeType?: string;
  readonly text: string;
}

export interface UserMessage {
  readonly role: "user";
  readonly content: string;
  readonly images?: readonly ImageInput[];
  readonly attachments?: readonly TextAttachment[];
}

export interface AssistantMessage {
  readonly role: "assistant";
  readonly content: string;
  readonly toolCalls: readonly ToolCall[];
}

export interface ToolMessage {
  readonly role: "tool";
  readonly toolCallId: string;
  readonly toolName: string;
  readonly content: string;
  readonly ok: boolean;
}

/** One entry in the conversation transcript. */
export type Message = SystemMessage | UserMessage | AssistantMessage | ToolMessage;

/** A model's reply: assistant text, plus any tool calls it wants to make. */
export interface ModelResponse {
  readonly content: string;
  readonly toolCalls: readonly ToolCall[];
}

/** A tool call paired with the risk the system assigned it (head-of-queue first). */
export interface PlannedCall {
  readonly call: ToolCall;
  readonly risk: Risk;
}
