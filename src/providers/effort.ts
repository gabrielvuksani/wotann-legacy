/**
 * Reasoning effort: how much the model deliberates before answering. This is OpenAI's scale (the
 * gpt-5 family added "minimal"); higher means slower but more careful. It is optional everywhere -
 * a request that omits it gets the model's own default. Lives in providers/ because, like a model
 * id, it is provider-shaped vocabulary the pure core never names.
 */
export type ReasoningEffort = "minimal" | "low" | "medium" | "high";

export const REASONING_EFFORTS: readonly ReasoningEffort[] = ["minimal", "low", "medium", "high"];

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === "string" && (REASONING_EFFORTS as readonly string[]).includes(value);
}
