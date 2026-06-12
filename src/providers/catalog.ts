import type { ReasoningEffort } from "./effort";

/** One reasoning-effort choice the composer pill offers, with the design's plain-language label. */
export interface EffortOption {
  readonly value: ReasoningEffort;
  readonly label: string;
}

/** A model the user can pick for a conversation, grouped by the provider that serves it. */
export interface ModelOption {
  readonly id: string;
  readonly label: string;
  readonly provider: string;
  readonly efforts: readonly EffortOption[];
  readonly isDefault?: boolean;
  /** True/false when verified; undefined means this build has not proven the image-input boundary. */
  readonly supportsImages?: boolean;
}

// The reasoning ladder offered on the pill, labelled by the model's own scale (no marketing names like
// "Fast"): Low / Medium / High / Extra High - the model's full deliberation range, with xhigh kept as
// the wire value for the hardest asks. "minimal" is left off the consumer pill (too terse for real agent work).
const SPEED_LADDER: readonly EffortOption[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra High" },
];

/**
 * The models the composer pill offers. Curated and honest: ONLY models verified to work on the
 * configured provider path. Today that is gpt-5.5 with the Low/Medium/High/Xhigh effort ladder, all proven
 * live on the ChatGPT-subscription endpoint (config.ts's default). gpt-5.5-codex was offered once
 * and pulled: the endpoint rejects it ("not supported when using Codex with a ChatGPT account",
 * 400) - a reminder that served ids are volatile (#82). The list is the pill's MENU, not a hard
 * gate: session.model accepts any model id (that namespace is the provider's, not ours), so an
 * unsupported one fails honestly at turn time. More models + providers slot in here once VERIFIED.
 */
export const MODEL_CATALOG: readonly ModelOption[] = [
  { id: "gpt-5.5", label: "GPT-5.5", provider: "OpenAI", efforts: SPEED_LADDER, isDefault: true },
];

// Gemini thinking maps the whole ladder onto low/high in the adapter; the pill offers the ladder
// ends only, so what the user picks is what the wire actually expresses.
const GEMINI_LADDER: readonly EffortOption[] = [
  { value: "low", label: "Low" },
  { value: "high", label: "High" },
];

const GEMINI_CATALOG: readonly ModelOption[] = [
  { id: "gemini-3.1-pro-preview", label: "Gemini 3.1 Pro", provider: "Google", efforts: GEMINI_LADDER },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash", provider: "Google", efforts: GEMINI_LADDER, isDefault: true },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite", provider: "Google", efforts: GEMINI_LADDER },
];

// NVIDIA's hosted catalog (build.nvidia.com) behind the OpenAI wire. reasoning_effort is not part
// of that contract, so these offer no effort ladder and the adapter never sends one (2026-06 ids, #82).
const NVIDIA_CATALOG: readonly ModelOption[] = [
  {
    id: "nvidia/nemotron-3-ultra-550b-a55b",
    label: "Nemotron 3 Ultra",
    provider: "NVIDIA",
    efforts: [],
    isDefault: true,
    supportsImages: false,
  },
  {
    id: "nvidia/nemotron-3-super-120b-a12b",
    label: "Nemotron 3 Super",
    provider: "NVIDIA",
    efforts: [],
    supportsImages: false,
  },
  { id: "moonshotai/kimi-k2.5", label: "Kimi K2.5", provider: "NVIDIA", efforts: [], supportsImages: false },
];

// Local servers have no curated menu at all: whatever the user pulled into LM Studio or Ollama IS
// the menu, served live; an empty fallback here keeps us from inventing model ids.
const LOCAL_KINDS = new Set(["lmstudio", "ollama"]);
const EMPTY_CATALOG: readonly ModelOption[] = [];

/** The menu for the configured provider kind; unknown kinds fall back to the OpenAI-path catalog. */
export function catalogForProvider(kind: string | undefined): readonly ModelOption[] {
  if (kind === "gemini") return GEMINI_CATALOG;
  if (kind === "nvidia") return NVIDIA_CATALOG;
  if (kind !== undefined && LOCAL_KINDS.has(kind)) return EMPTY_CATALOG;
  return MODEL_CATALOG;
}

/** The default model option of a catalog (the one flagged default, or the first as a fallback). */
export function defaultModel(catalog: readonly ModelOption[] = MODEL_CATALOG): ModelOption {
  return catalog.find((m) => m.isDefault) ?? catalog[0]!;
}

// The pill's group name per provider kind, for live-listed models the curated catalog has no entry for.
const LIVE_GROUP_NAMES: Record<string, string> = {
  "openai-compatible": "OpenAI",
  gemini: "Google",
  nvidia: "NVIDIA",
  lmstudio: "LM Studio",
  ollama: "Ollama",
};

/** The human name for a provider kind: the grouped menu's section header and the "this conversation
 * is set to X" phrasing. Falls back to the kind itself rather than inventing a name. */
export function providerGroupName(kind: string | undefined): string {
  if (kind === "chatgpt-subscription") return "ChatGPT plan";
  return LIVE_GROUP_NAMES[kind ?? ""] ?? kind ?? "Models";
}

/** A readable label for a served id the catalog does not know: drop the vendor path prefix and
 * let the id speak ("moonshotai/kimi-k2.5" -> "kimi-k2.5"). Honest over pretty - invented marketing
 * names for unknown ids would be guessing. */
function liveLabel(id: string): string {
  const tail = id.includes("/") ? id.slice(id.lastIndexOf("/") + 1) : id;
  return tail.length > 0 ? tail : id;
}

/** The effort ladder a live-listed id can actually express on its provider's wire: the curated
 * entry's ladder when we know the id; otherwise the kind's capability (gpt-5 family takes
 * reasoning_effort, gemini maps the ladder ends onto thinking) - and none when unproven. */
function liveEfforts(kind: string | undefined, id: string): readonly EffortOption[] {
  if (kind === "gemini") return GEMINI_LADDER;
  if (kind === "openai-compatible" && id.startsWith("gpt-5")) return SPEED_LADDER;
  return [];
}

/** Whether a provider/model pair can express a reasoning-effort ladder on its wire. `false` only
 * for catalog-known models with an empty ladder (e.g. the NVIDIA nemotron family) - some
 * OpenAI-compatible servers reject unknown fields rather than ignore them, so the runtime drops
 * the effort for those instead of sending a knob the model cannot turn. Unknown stays undefined. */
export function modelSupportsEffort(kind: string | undefined, model: string | null | undefined): boolean | undefined {
  if (model === null || model === undefined || model.length === 0) return undefined;
  const known = catalogForProvider(kind).find((m) => m.id === model);
  if (known !== undefined) return known.efforts.length > 0;
  return liveEfforts(kind, model).length > 0 ? true : undefined;
}

/** Whether this build has verified image input for a provider/model pair. `undefined` means unknown,
 * not "safe to claim vision". The runtime only strips images for known-unsupported pairs; unknown
 * models still fail honestly at the provider boundary if their API rejects images. */
export function modelSupportsImages(kind: string | undefined, model: string | null | undefined): boolean | undefined {
  if (model === null || model === undefined || model.length === 0) return undefined;
  const known = catalogForProvider(kind).find((m) => m.id === model)?.supportsImages;
  if (known !== undefined) return known;
  if (kind === "nvidia" && model.startsWith("nvidia/nemotron-3-")) return false;
  return undefined;
}

/**
 * Merge ids served live by the provider with the curated catalog's metadata: a known id keeps its
 * label and ladder, an unknown one gets honest fallbacks. The default prefers the configured model
 * (what the user picked in Settings), then the curated default when served, then the first id.
 */
export function optionsForLiveIds(
  kind: string | undefined,
  ids: readonly string[],
  configuredModel?: string | null,
): readonly ModelOption[] {
  const curated = catalogForProvider(kind);
  const group = LIVE_GROUP_NAMES[kind ?? ""] ?? curated[0]?.provider ?? "Models";
  const defaultId =
    configuredModel != null && ids.includes(configuredModel)
      ? configuredModel
      : (ids.find((id) => curated.some((m) => m.id === id && (m.isDefault ?? false))) ?? ids[0]);
  return ids.map((id) => {
    const known = curated.find((m) => m.id === id);
    return {
      id,
      label: known?.label ?? liveLabel(id),
      provider: known?.provider ?? group,
      efforts: known?.efforts ?? liveEfforts(kind, id),
      isDefault: id === defaultId,
      ...(known?.supportsImages !== undefined ? { supportsImages: known.supportsImages } : {}),
    };
  });
}
