import type { ModelProvider } from "./types";
import { openAICompatibleProvider } from "./openai-compatible";

/**
 * Local model servers as first-class providers. LM Studio and Ollama both speak the OpenAI
 * chat-completions wire on localhost with no API key, so each is a preset over the
 * openai-compatible adapter - nothing leaves the machine, and the model menu comes live from
 * the server's own /models listing.
 */
export const LMSTUDIO_DEFAULT_BASE_URL = "http://127.0.0.1:1234/v1";
export const OLLAMA_DEFAULT_BASE_URL = "http://127.0.0.1:11434/v1";

export interface LocalProviderConfig {
  readonly model: string;
  /** Override for a non-default port or a server on another machine on the LAN. */
  readonly baseUrl?: string;
  /** Some local setups front the server with a key-checking proxy; plain installs need none. */
  readonly apiKey?: string;
  readonly fetchImpl?: typeof fetch;
}

export function lmStudioProvider(config: LocalProviderConfig): ModelProvider {
  const inner = openAICompatibleProvider({
    ...config,
    apiKey: config.apiKey ?? "",
    baseUrl: config.baseUrl ?? LMSTUDIO_DEFAULT_BASE_URL,
  });
  return { ...inner, id: "lmstudio" };
}

export function ollamaProvider(config: LocalProviderConfig): ModelProvider {
  const inner = openAICompatibleProvider({
    ...config,
    apiKey: config.apiKey ?? "",
    baseUrl: config.baseUrl ?? OLLAMA_DEFAULT_BASE_URL,
  });
  return { ...inner, id: "ollama" };
}
