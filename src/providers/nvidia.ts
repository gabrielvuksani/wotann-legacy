import type { ModelProvider } from "./types";
import { openAICompatibleProvider } from "./openai-compatible";

/** NVIDIA's hosted models (build.nvidia.com, nvapi- keys) speak the OpenAI chat-completions wire,
 * so this is a preset over the openai-compatible adapter rather than a fourth wire format. */
export const NVIDIA_DEFAULT_BASE_URL = "https://integrate.api.nvidia.com/v1";

export interface NvidiaConfig {
  readonly apiKey: string;
  readonly model: string;
  /** Defaults to the hosted NIM endpoint; override for a self-hosted NIM. */
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

export function nvidiaProvider(config: NvidiaConfig): ModelProvider {
  const inner = openAICompatibleProvider({ ...config, baseUrl: config.baseUrl ?? NVIDIA_DEFAULT_BASE_URL });
  return { ...inner, id: "nvidia" };
}
