import { z } from "zod";
import { defineMethod } from "../method";
import { catalogForProvider, defaultModel, optionsForLiveIds } from "../../providers/catalog";
import type { ModelOption } from "../../providers/catalog";
import type { Json } from "../../shared/json";

/** Flatten a catalog model into a plain JSON payload the app pill can render. */
function toWire(m: ModelOption): Json {
  return {
    id: m.id,
    label: m.label,
    provider: m.provider,
    efforts: m.efforts.map((e) => ({ value: e.value, label: e.label })),
    isDefault: m.isDefault ?? false,
  };
}

/**
 * The models the composer pill can offer for the CONFIGURED provider, plus which id is the default.
 * Served LIVE from the provider's own listing when it has one (cached briefly in the auth session),
 * so the menu is what the provider offers today; the curated catalog is the fallback when the
 * listing is unavailable and stays the source of effort-capability metadata. No params - the menu
 * is the same for every conversation; per-conversation choice is set with `session.model`.
 */
export const method = defineMethod({
  name: "models.list",
  params: z.object({}),
  async handle(_params, ctx) {
    const info = ctx.services.providerInfo;
    const live = (await ctx.services.auth?.liveModels().catch(() => null)) ?? null;
    const catalog: readonly ModelOption[] =
      live !== null && live.length > 0 ? optionsForLiveIds(info?.kind, live, info?.model) : catalogForProvider(info?.kind);
    // Local kinds have no curated fallback: when the server is unreachable the menu is honestly
    // empty and the pill keeps showing the configured model.
    if (catalog.length === 0) return { models: [], defaultModel: info?.model ?? "" };
    return { models: catalog.map(toWire), defaultModel: defaultModel(catalog).id };
  },
});
