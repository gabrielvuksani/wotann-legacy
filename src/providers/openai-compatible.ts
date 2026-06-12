import type { CompletionOptions, CompletionRequest, ModelProvider } from "./types";
import { consumeChatStream } from "./openai-stream";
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
      // Stream when someone is watching (onDelta wired), so the answer appears live; otherwise the
      // plain JSON response is simpler and some gateways still handle it better.
      const streaming = opts?.onDelta !== undefined;
      const body = {
        // A per-call model (the conversation's selection) overrides the configured default.
        model: opts?.model ?? config.model,
        messages: request.messages.map(toWireMessage),
        ...(opts?.effort ? { reasoning_effort: opts.effort } : {}),
        // prompt_cache_key is OpenAI's wire; other compatible gateways (NVIDIA, local servers)
        // may reject unknown fields, so only the real host gets the cache hint.
        ...(opts?.cacheKey !== undefined && baseUrl.includes("api.openai.com")
          ? { prompt_cache_key: opts.cacheKey }
          : {}),
        ...(streaming ? { stream: true } : {}),
        ...(hasTools
          ? { tools: request.tools.map(toWireTool), tool_choice: "auto" as const }
          : {}),
      };

      // A whole-request ceiling (kill switch OR timeout) - generous, never a short connect one.
      const { signal, clear } = timeoutSignal(opts?.signal, TOTAL_TIMEOUT_MS);
      try {
        const response = await doFetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            // Local servers (LM Studio, Ollama) speak this wire keyless; only send auth when a key exists.
            ...(config.apiKey.length > 0 ? { authorization: `Bearer ${config.apiKey}` } : {}),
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

        if (streaming) return await consumeChatStream(response, opts?.onDelta);
        const json: unknown = await response.json();
        return parseWireResponse(json);
      } finally {
        clear();
      }
    },
  };
}
