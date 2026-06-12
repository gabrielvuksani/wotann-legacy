import type { CompletionOptions, CompletionRequest, ModelProvider } from "./types";
import { consumeChatStream } from "./openai-stream";
import { toWireMessage, toWireTool } from "./openai-wire";
import { timeoutSignal, CONNECT_TIMEOUT_MS, TOTAL_TIMEOUT_MS } from "./request-timeout";

export interface OpenAICompatibleConfig {
  readonly apiKey: string;
  readonly model: string;
  /** Defaults to OpenAI; override for any OpenAI-compatible gateway or a local server. */
  readonly baseUrl?: string;
  /** Injectable fetch, for tests. */
  readonly fetchImpl?: typeof fetch;
  /** Injectable connect ceiling, for tests; live calls use CONNECT_TIMEOUT_MS. */
  readonly connectTimeoutMs?: number;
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
        // prompt_cache_key is OpenAI's wire; other compatible gateways (NVIDIA, local servers)
        // may reject unknown fields, so only the real host gets the cache hint.
        ...(opts?.cacheKey !== undefined && baseUrl.includes("api.openai.com")
          ? { prompt_cache_key: opts.cacheKey }
          : {}),
        // ALWAYS stream, watched or not (an unwatched call just discards deltas). A plain JSON
        // response holds the connection silent for the model's whole think time, so the only
        // stall bound for background turns (verify, extraction, goals, subagents) was the 600s
        // total ceiling. A stream produces headers immediately, which lets the connect ceiling
        // below catch a dead connection in seconds - and it is the SAME wire path every watched
        // turn already exercises daily on these gateways.
        stream: true,
        ...(hasTools
          ? { tools: request.tools.map(toWireTool), tool_choice: "auto" as const }
          : {}),
      };

      // Two ceilings, both joined with the kill switch: a connect bound until the response
      // begins (a silence before headers is a dead connection, not a thinking model), then the
      // generous whole-request ceiling over the stream itself.
      const total = timeoutSignal(opts?.signal, TOTAL_TIMEOUT_MS);
      const connect = timeoutSignal(total.signal, config.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
      try {
        const response = await doFetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            // Local servers (LM Studio, Ollama) speak this wire keyless; only send auth when a key exists.
            ...(config.apiKey.length > 0 ? { authorization: `Bearer ${config.apiKey}` } : {}),
          },
          body: JSON.stringify(body),
          signal: connect.signal, // kill switch + total ceiling + connect ceiling, combined
        });
        connect.clear(); // the response began; the stream stays bounded by the total ceiling

        if (!response.ok) {
          const detail = await response.text().catch(() => "");
          throw new Error(
            `model request failed: ${response.status} ${response.statusText} ${detail}`.trim(),
          );
        }

        return await consumeChatStream(response, opts?.onDelta);
      } finally {
        connect.clear();
        total.clear();
      }
    },
  };
}
