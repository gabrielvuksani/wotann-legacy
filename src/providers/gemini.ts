import type { CompletionOptions, CompletionRequest, ModelProvider } from "./types";
import { toGeminiContents, toGeminiThinkingLevel, toGeminiTool } from "./gemini-wire";
import { consumeGeminiStream, parseGeminiResponse } from "./gemini-stream";
import { ProviderAuthError } from "./errors";
import { timeoutSignal, TOTAL_TIMEOUT_MS } from "./request-timeout";

export interface GeminiConfig {
  readonly apiKey: string;
  readonly model: string;
  /** Defaults to the Gemini API; override for a compatible gateway. */
  readonly baseUrl?: string;
  /** Injectable fetch, for tests. */
  readonly fetchImpl?: typeof fetch;
}

const DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/**
 * The Gemini generateContent adapter behind `ModelProvider` - raw fetch like its siblings, so the
 * daemon stays dependency-free and the core never knows which brand answered.
 */
export function geminiProvider(config: GeminiConfig): ModelProvider {
  const baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const doFetch = config.fetchImpl ?? fetch;

  return {
    id: "gemini",
    async complete(request: CompletionRequest, opts?: CompletionOptions) {
      const model = opts?.model ?? config.model;
      const streaming = opts?.onDelta !== undefined;
      const { systemInstruction, contents } = toGeminiContents(request.messages);
      const body = {
        contents,
        ...(systemInstruction.length > 0 ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
        ...(request.tools.length > 0 ? { tools: [toGeminiTool(request.tools)] } : {}),
        ...(opts?.effort
          ? { generationConfig: { thinkingConfig: { thinkingLevel: toGeminiThinkingLevel(opts.effort) } } }
          : {}),
      };
      const verb = streaming ? "streamGenerateContent?alt=sse" : "generateContent";

      const { signal, clear } = timeoutSignal(opts?.signal, TOTAL_TIMEOUT_MS);
      try {
        const response = await doFetch(`${baseUrl}/models/${encodeURIComponent(model)}:${verb}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": config.apiKey,
          },
          body: JSON.stringify(body),
          signal,
        });

        if (response.status === 401 || response.status === 403) {
          const detail = await response.text().catch(() => "");
          throw new ProviderAuthError(`gemini auth failed: ${response.status} ${detail}`.trim());
        }
        if (!response.ok) {
          const detail = await response.text().catch(() => "");
          throw new Error(`model request failed: ${response.status} ${response.statusText} ${detail}`.trim());
        }

        if (streaming) return await consumeGeminiStream(response, opts?.onDelta);
        return parseGeminiResponse(await response.json());
      } finally {
        clear();
      }
    },
  };
}
