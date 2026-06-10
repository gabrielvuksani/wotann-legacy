import type { ProviderConfig } from "./factory";
import { LMSTUDIO_DEFAULT_BASE_URL, OLLAMA_DEFAULT_BASE_URL } from "./local";

/**
 * Served-model ids fetched live from the configured provider, so the pill's menu is what the
 * provider actually offers today instead of a hardcoded list that rots (#82). Returns null when
 * the kind has no listing wire (the ChatGPT-subscription menu is curated - the endpoint rejects
 * arbitrary ids - and scripted has no wire) or when the fetch fails; callers fall back to the
 * curated catalog, which stays as the offline answer and the capability map.
 */
const OPENAI_DEFAULT_BASE = "https://api.openai.com/v1";
const NVIDIA_DEFAULT_BASE = "https://integrate.api.nvidia.com/v1";
const GEMINI_DEFAULT_BASE = "https://generativelanguage.googleapis.com/v1beta";
const LIST_TIMEOUT_MS = 5_000;

/** GET {base}/models on the OpenAI wire. The bearer is omitted when no key is configured - local
 * servers (LM Studio, Ollama) speak this exact wire keyless. */
async function openAIWireIds(
  baseUrl: string,
  apiKey: string | undefined,
  doFetch: typeof fetch,
): Promise<readonly string[] | null> {
  const response = await doFetch(`${baseUrl.replace(/\/+$/, "")}/models`, {
    headers: {
      accept: "application/json",
      ...(apiKey !== undefined && apiKey.length > 0 ? { authorization: `Bearer ${apiKey}` } : {}),
    },
    signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
  });
  if (!response.ok) return null;
  const json = (await response.json()) as { data?: unknown };
  if (!Array.isArray(json.data)) return null;
  const ids = json.data
    .map((entry) => (entry as { id?: unknown }).id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
  return ids.length > 0 ? ids : null;
}

/** Gemini's models listing: only models that can actually generate (not embeddings), with the
 * wire's `models/` prefix stripped so ids match what the adapter sends. */
async function geminiIds(
  baseUrl: string,
  apiKey: string,
  doFetch: typeof fetch,
): Promise<readonly string[] | null> {
  const response = await doFetch(`${baseUrl.replace(/\/+$/, "")}/models`, {
    headers: { accept: "application/json", "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
  });
  if (!response.ok) return null;
  const json = (await response.json()) as { models?: unknown };
  if (!Array.isArray(json.models)) return null;
  const ids = json.models
    .filter((entry) => {
      const methods = (entry as { supportedGenerationMethods?: unknown }).supportedGenerationMethods;
      return Array.isArray(methods) && methods.includes("generateContent");
    })
    .map((entry) => (entry as { name?: unknown }).name)
    .filter((name): name is string => typeof name === "string" && name.length > 0)
    .map((name) => name.replace(/^models\//, ""));
  return ids.length > 0 ? ids : null;
}

export async function listLiveModelIds(
  config: ProviderConfig,
  fetchImpl?: typeof fetch,
): Promise<readonly string[] | null> {
  const doFetch = fetchImpl ?? fetch;
  try {
    switch (config.kind) {
      case "openai-compatible":
        return await openAIWireIds(config.baseUrl ?? OPENAI_DEFAULT_BASE, config.apiKey, doFetch);
      case "nvidia":
        return await openAIWireIds(config.baseUrl ?? NVIDIA_DEFAULT_BASE, config.apiKey, doFetch);
      case "gemini":
        return await geminiIds(config.baseUrl ?? GEMINI_DEFAULT_BASE, config.apiKey, doFetch);
      case "lmstudio":
        return await openAIWireIds(config.baseUrl ?? LMSTUDIO_DEFAULT_BASE_URL, config.apiKey, doFetch);
      case "ollama":
        return await openAIWireIds(config.baseUrl ?? OLLAMA_DEFAULT_BASE_URL, config.apiKey, doFetch);
      default:
        return null;
    }
  } catch {
    return null; // network trouble or timeout: the curated catalog serves until the next ask
  }
}
