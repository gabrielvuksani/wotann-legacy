import type { Json } from "../shared/json";
import type { Message, ModelResponse } from "../core/types";
import type { ReasoningEffort } from "./effort";

/** A tool described to the model: name, prose description, and JSON-Schema parameters. */
export interface ToolSchema {
  readonly name: string;
  readonly description: string;
  readonly parameters: Json;
}

/** Everything a model needs to choose the next step: the transcript and the available tools. */
export interface CompletionRequest {
  readonly messages: readonly Message[];
  readonly tools: readonly ToolSchema[];
}

/** Optional per-call behavior, e.g. a sink for live answer-text streaming. */
export interface CompletionOptions {
  readonly onDelta?: (text: string) => void;
  /** Cancels an in-flight request (the kill switch); adapters forward it to `fetch`. */
  readonly signal?: AbortSignal;
  /**
   * The conversation's chosen model (from its `model_set` projection), overriding the adapter's
   * configured default for this call. Provider-shaped; the pure core never sets it.
   */
  readonly model?: string;
  /** The conversation's chosen reasoning effort; omitted means the model's own default. */
  readonly effort?: ReasoningEffort;
  /**
   * A stable per-conversation key adapters may pass as the provider's prompt-cache hint
   * (`prompt_cache_key`), so the many near-identical requests of one tool loop reuse their
   * cached prefix instead of re-paying full prompt processing on every model call.
   */
  readonly cacheKey?: string;
}

/**
 * The provider-neutral seam. The whole product talks to models through this and
 * only this. `id` is an adapter identifier ("scripted", "openai-compatible") -
 * never a model brand surfaced to the core. Adapters live here; the core never
 * imports them.
 */
export interface ModelProvider {
  readonly id: string;
  complete(request: CompletionRequest, opts?: CompletionOptions): Promise<ModelResponse>;
}
