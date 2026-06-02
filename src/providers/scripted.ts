import type { ModelResponse } from "../core/types";
import type { CompletionRequest, ModelProvider } from "./types";

/** A scripted provider also exposes the requests it received, for assertions. */
export interface ScriptedProvider extends ModelProvider {
  readonly calls: readonly CompletionRequest[];
}

/**
 * A deterministic provider driven by a fixed queue of replies. Used by tests and
 * by the keyless `--demo` to drive the real loop without a network or API key.
 * Once the queue is exhausted it returns an empty final reply (ends the turn).
 */
export function scriptedProvider(replies: readonly ModelResponse[]): ScriptedProvider {
  const calls: CompletionRequest[] = [];
  let index = 0;
  return {
    id: "scripted",
    calls,
    async complete(request: CompletionRequest): Promise<ModelResponse> {
      calls.push(request);
      const reply = replies[index] ?? { content: "", toolCalls: [] };
      index += 1;
      return reply;
    },
  };
}
