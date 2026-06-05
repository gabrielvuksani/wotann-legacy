import type { CompletionOptions, CompletionRequest, ModelProvider } from "./types";
import { parseWireResponse, toWireMessage, toWireTool } from "./openai-wire";
import { timeoutSignal, TOTAL_TIMEOUT_MS } from "./request-timeout";

export interface OpenAICompatibleConfig {
  readonly apiKey: string;
  readonly model: string;
  /** Defaults to OpenAI; override for any OpenAI-compatible gateway or a local server. */
  readonly baseUrl?: string;
  /** Injectable fetch, for tests. */
  readonly fetchImpl?: typeof fetch;
}

const DEFAULT_BASE_URL = "https://api.openai.com/v1";

/**
 * The one real model adapter in v0. Speaks the OpenAI chat-completions wire
 * format, which a large share of providers and local servers also speak. It is
 * just an adapter behind `ModelProvider` - the core never imports it, and
 * swapping it for another adapter changes nothing upstream.
 */
export function openAICompatibleProvider(config: OpenAICompatibleConfig): ModelProvider {
  const baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const doFetch = config.fetchImpl ?? fetch;

  return {
    id: "openai-compatible",
    async complete(request: CompletionRequest, opts?: CompletionOptions) {
      const hasTools = request.tools.length > 0;
      const body = {
        // A per-call model (the conversation's selection) overrides the configured default.
        model: opts?.model ?? config.model,
        messages: request.messages.map(toWireMessage),
        ...(opts?.effort ? { reasoning_effort: opts.effort } : {}),
        ...(hasTools
          ? { tools: request.tools.map(toWireTool), tool_choice: "auto" as const }
          : {}),
      };

      // A whole-request ceiling (kill switch OR timeout): this adapter is non-streaming, so the model's
      // thinking time is the time to first byte - a generous total timeout, never a short connect one.
      const { signal, clear } = timeoutSignal(opts?.signal, TOTAL_TIMEOUT_MS);
      try {
        const response = await doFetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify(body),
          signal, // the kill switch and the timeout, combined
        });

        if (!response.ok) {
          const detail = await response.text().catch(() => "");
          throw new Error(
            `model request failed: ${response.status} ${response.statusText} ${detail}`.trim(),
          );
        }

        const json: unknown = await response.json();
        return parseWireResponse(json);
      } finally {
        clear();
      }
    },
  };
}
