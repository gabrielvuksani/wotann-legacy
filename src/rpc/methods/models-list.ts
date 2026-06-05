import { z } from "zod";
import { defineMethod } from "../method";
import { MODEL_CATALOG, defaultModel } from "../../providers/catalog";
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
 * The models the composer pill can offer, plus which id is the default. Static and curated today
 * (see providers/catalog.ts); becomes provider-aware as more adapters land. No params - the menu is
 * the same for every conversation; per-conversation choice is set with `session.model`.
 */
export const method = defineMethod({
  name: "models.list",
  params: z.object({}),
  handle() {
    return { models: MODEL_CATALOG.map(toWire), defaultModel: defaultModel().id };
  },
});
