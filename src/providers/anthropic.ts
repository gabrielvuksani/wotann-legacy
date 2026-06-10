import type { CompletionOptions, CompletionRequest, ModelProvider } from "./types";
import { supportsAdaptiveThinking, toAnthropicEffort, toAnthropicMessages, toAnthropicTool } from "./anthropic-wire";
import { consumeAnthropicStream, parseAnthropicResponse } from "./anthropic-stream";
import { ProviderAuthError } from "./errors";
import { timeoutSignal, TOTAL_TIMEOUT_MS } from "./request-timeout";

export interface AnthropicConfig {
  readonly apiKey: string;
  readonly model: string;
  /** Defaults to the Anthropic API; override for a compatible gateway. */
  readonly baseUrl?: string;
  /** Injectable fetch, for tests. */
  readonly fetchImpl?: typeof fetch;
}

const DEFAULT_BASE_URL = "https://api.anthropic.com/v1";
const API_VERSION = "2023-06-01";
// max_tokens is required on this wire. Streaming gets room to work; non-streaming stays under
// HTTP timeouts (per Anthropic's own guidance).
const MAX_TOKENS_STREAMING = 64_000;
const MAX_TOKENS_BUFFERED = 16_000;

/**
 * The Anthropic Messages adapter behind `ModelProvider` - raw fetch like its siblings, so the
 * daemon stays dependency-free and the core never knows which brand answered.
 */
export function anthropicProvider(config: AnthropicConfig): ModelProvider {
  const baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const doFetch = config.fetchImpl ?? fetch;

  return {
    id: "anthropic",
    async complete(request: CompletionRequest, opts?: CompletionOptions) {
      const model = opts?.model ?? config.model;
      const streaming = opts?.onDelta !== undefined;
      const { system, turns } = toAnthropicMessages(request.messages);
      const effort = opts?.effort ? toAnthropicEffort(model, opts.effort) : null;
      const body = {
        model,
        max_tokens: streaming ? MAX_TOKENS_STREAMING : MAX_TOKENS_BUFFERED,
        messages: turns,
        ...(system.length > 0 ? { system } : {}),
        ...(supportsAdaptiveThinking(model) ? { thinking: { type: "adaptive" as const } } : {}),
        ...(effort !== null ? { output_config: { effort } } : {}),
        ...(streaming ? { stream: true } : {}),
        ...(request.tools.length > 0 ? { tools: request.tools.map(toAnthropicTool) } : {}),
      };

      const { signal, clear } = timeoutSignal(opts?.signal, TOTAL_TIMEOUT_MS);
      try {
        const response = await doFetch(`${baseUrl}/messages`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": config.apiKey,
            "anthropic-version": API_VERSION,
          },
          body: JSON.stringify(body),
          signal,
        });

        if (response.status === 401 || response.status === 403) {
          const detail = await response.text().catch(() => "");
          throw new ProviderAuthError(`anthropic auth failed: ${response.status} ${detail}`.trim());
        }
        if (!response.ok) {
          const detail = await response.text().catch(() => "");
          throw new Error(`model request failed: ${response.status} ${response.statusText} ${detail}`.trim());
        }

        if (streaming) return await consumeAnthropicStream(response, opts?.onDelta);
        return parseAnthropicResponse(await response.json());
      } finally {
        clear();
      }
    },
  };
}
