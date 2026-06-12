import { ProviderAuthError } from "../providers/errors";

// What a model failure looks like to the USER. Raw provider errors carry JSON payloads,
// status codes, and plan internals; the chat reply must say what happened and what to do
// next in plain language, while the raw message stays in the durable log for diagnostics.

const PUBLIC_ERROR_MAX_LENGTH = 180;

function objectValue(value: unknown): { readonly [key: string]: unknown } | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as { readonly [key: string]: unknown }
    : undefined;
}

function parseJsonTail(message: string): unknown {
  const start = message.indexOf("{");
  if (start === -1) return null;
  try {
    return JSON.parse(message.slice(start));
  } catch {
    return null;
  }
}

/** Pull the structured bits (error type, reset hint) out of a provider error message's JSON tail. */
export function providerErrorPayload(message: string): {
  readonly type?: string;
  readonly resetSeconds?: number;
} {
  const root = objectValue(parseJsonTail(message));
  const error = objectValue(root?.["error"]);
  const type = error?.["type"] ?? root?.["type"];
  const resetSeconds =
    error?.["resets_in_seconds"] ?? root?.["resets_in_seconds"] ?? error?.["retry_after"] ?? root?.["retry_after"];
  return {
    ...(typeof type === "string" ? { type } : {}),
    ...(typeof resetSeconds === "number" && Number.isFinite(resetSeconds) ? { resetSeconds } : {}),
  };
}

function roughDuration(seconds: number): string {
  if (seconds < 90) return "less than a minute";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(seconds / 3600);
  if (hours < 36) return `about ${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.round(seconds / 86400);
  return `about ${days} day${days === 1 ? "" : "s"}`;
}

function publicErrorDetail(message: string): string {
  const jsonStart = message.indexOf("{");
  const withoutPayload = (jsonStart === -1 ? message : message.slice(0, jsonStart)).trim();
  if (withoutPayload.length <= PUBLIC_ERROR_MAX_LENGTH) return withoutPayload;
  return `${withoutPayload.slice(0, PUBLIC_ERROR_MAX_LENGTH - 3)}...`;
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The user-facing reply for a model call that failed after retries. Never leaks raw payload JSON. */
export function publicModelErrorReply(err: unknown): string {
  const message = errMessage(err);
  const payload = providerErrorPayload(message);
  const searchText = `${message} ${payload.type ?? ""}`.toLowerCase();

  if (err instanceof ProviderAuthError) {
    const detail = publicErrorDetail(message);
    return detail.length > 0
      ? `I need you to sign in again before I can use the model. ${detail}`
      : "I need you to sign in again before I can use the model.";
  }

  if (
    payload.type === "usage_limit_reached" ||
    /\b429\b/.test(message) ||
    searchText.includes("usage limit") ||
    searchText.includes("rate limit") ||
    searchText.includes("too many requests")
  ) {
    const reset = payload.resetSeconds === undefined ? "" : ` It resets in ${roughDuration(payload.resetSeconds)}.`;
    return `The model is temporarily unavailable because the ChatGPT plan hit its usage limit.${reset} Try again later or switch to another configured provider.`;
  }

  if (/\b5\d\d\b/.test(message) || searchText.includes("service unavailable") || searchText.includes("server error")) {
    return "The model service is temporarily unavailable. I retried and it still failed.";
  }

  const detail = publicErrorDetail(message);
  return detail.length > 0 ? `I couldn't reach the model: ${detail}` : "I couldn't reach the model.";
}
