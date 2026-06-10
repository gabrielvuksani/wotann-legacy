import type { ModelResponse } from "../core/types";
import type { ModelProvider } from "./types";
import { scriptedProvider } from "./scripted";
import { anthropicProvider } from "./anthropic";
import { geminiProvider } from "./gemini";
import { nvidiaProvider } from "./nvidia";
import { openAICompatibleProvider } from "./openai-compatible";
import { chatgptSubscriptionProvider } from "./chatgpt-subscription";

/** The shape of a provider choice, resolved from config/env elsewhere. */
export type ProviderConfig =
  | { readonly kind: "scripted"; readonly replies: readonly ModelResponse[] }
  | {
      readonly kind: "openai-compatible";
      readonly apiKey: string;
      readonly model: string;
      readonly baseUrl?: string;
    }
  | {
      readonly kind: "anthropic";
      readonly apiKey: string;
      readonly model: string;
      readonly baseUrl?: string;
    }
  | {
      readonly kind: "gemini";
      readonly apiKey: string;
      readonly model: string;
      readonly baseUrl?: string;
    }
  | {
      readonly kind: "nvidia";
      readonly apiKey: string;
      readonly model: string;
      readonly baseUrl?: string;
    }
  | {
      readonly kind: "chatgpt-subscription";
      readonly model: string;
      readonly authPath?: string;
    };

/** The single site that maps a configuration to a concrete provider instance. */
export function createProvider(config: ProviderConfig): ModelProvider {
  switch (config.kind) {
    case "scripted":
      return scriptedProvider(config.replies);
    case "openai-compatible":
      return openAICompatibleProvider(config);
    case "anthropic":
      return anthropicProvider(config);
    case "gemini":
      return geminiProvider(config);
    case "nvidia":
      return nvidiaProvider(config);
    case "chatgpt-subscription":
      return chatgptSubscriptionProvider(config);
    default: {
      const exhaustive: never = config;
      throw new Error(`unknown provider config ${JSON.stringify(exhaustive)}`);
    }
  }
}
