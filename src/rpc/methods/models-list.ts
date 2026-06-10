import { z } from "zod";
import { defineMethod } from "../method";
import { catalogForProvider, defaultModel } from "../../providers/catalog";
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
 * Curated and verified per provider (see providers/catalog.ts). No params - the menu is the same
 * for every conversation; per-conversation choice is set with `session.model`.
 */
export const method = defineMethod({
  name: "models.list",
  params: z.object({}),
  handle(_params, ctx) {
    const catalog = catalogForProvider(ctx.services.providerInfo?.kind);
    return { models: catalog.map(toWire), defaultModel: defaultModel(catalog).id };
  },
});
