import { z } from "zod";
import { defineMethod } from "../method";
import { catalogForProvider, defaultModel, optionsForLiveIds, providerGroupName } from "../../providers/catalog";
import type { ModelOption } from "../../providers/catalog";
import type { RuntimeServices } from "../../runtime/services";
import type { Json } from "../../shared/json";

/** Flatten a catalog model into a plain JSON payload the app pill can render. */
function toWire(m: ModelOption): Json {
  return {
    id: m.id,
    label: m.label,
    provider: m.provider,
    efforts: m.efforts.map((e) => ({ value: e.value, label: e.label })),
    isDefault: m.isDefault ?? false,
    supportsImages: m.supportsImages ?? null,
  };
}

interface Menu {
  readonly models: Json[];
  readonly defaultModel: string;
}

/** A kind's menu from its live listing when one came back, else the curated catalog. Local kinds
 * have no curated fallback: a dead server yields an honestly empty menu, never invented ids. */
function menuOf(kind: string | undefined, live: readonly string[] | null, configuredModel: string | null): Menu {
  const catalog =
    live !== null && live.length > 0 ? optionsForLiveIds(kind, live, configuredModel) : catalogForProvider(kind);
  if (catalog.length === 0) return { models: [], defaultModel: configuredModel ?? "" };
  return { models: catalog.map(toWire), defaultModel: defaultModel(catalog).id };
}

// A menu must open fast even when a configured provider is unreachable (a sleeping local
// server hangs its listing until the 5s fetch abort, and the grouped menu waits on the
// slowest kind). Wait briefly; past the deadline serve the curated catalog NOW - the fetch
// keeps running underneath and lands in the listing cache, so the next ask gets live ids.
const MENU_WAIT_MS = 1_200;

function boundedListing(listing: Promise<readonly string[] | null>): Promise<readonly string[] | null> {
  return Promise.race([
    listing.catch(() => null),
    new Promise<null>((resolve) => {
      const timer = setTimeout(() => resolve(null), MENU_WAIT_MS);
      timer.unref?.();
    }),
  ]);
}

/** The ACTIVE provider's menu, served through the auth session so an env-configured provider
 * (no store entry) still lists live. */
async function activeMenu(services: RuntimeServices): Promise<Menu> {
  const info = services.providerInfo;
  const listing = services.auth?.liveModels();
  const live = listing !== undefined ? await boundedListing(listing) : null;
  return menuOf(info?.kind, live, info?.model ?? null);
}

/** One configured (non-active) provider's menu, resolved through the router. */
async function routedMenu(services: RuntimeServices, kind: string): Promise<Menu> {
  const router = services.providerRouter;
  const config = router?.configFor(kind) ?? null;
  if (router === undefined || config === null) return { models: [], defaultModel: "" };
  const live = await boundedListing(router.liveModelsFor(kind));
  return menuOf(kind, live, "model" in config ? config.model : null);
}

/**
 * The models the composer pill can offer, and which id is the default. Three shapes:
 * no params = the ACTIVE provider's flat menu (what older clients always got); `provider` = that
 * configured provider's flat menu; `all` = every configured provider's menu as `groups` (active
 * first) PLUS the active flat menu, so the pill builds its whole grouped picker from one call.
 * Menus are served LIVE from each provider's own listing when it has one (briefly cached), with
 * the curated catalog as fallback and effort-capability source. Per-conversation choice is set
 * with `session.model` - including its `provider` when the pick is outside the active group.
 */
export const method = defineMethod({
  name: "models.list",
  params: z.object({
    provider: z.string().min(1).max(64).optional(),
    all: z.boolean().optional(),
  }),
  async handle(params, ctx): Promise<Json> {
    if (params.all === true) {
      const info = ctx.services.providerInfo;
      // The live auth state is the truth for which kind is active (the store can lag an adopt);
      // an env-configured active provider missing from the store still leads the groups.
      const others = (ctx.services.providerRouter?.configuredKinds() ?? [])
        .filter((row) => row.kind !== info?.kind)
        .map((row) => row.kind);
      const ordered = info !== undefined ? [info.kind, ...others] : others;
      const groups = await Promise.all(
        ordered.map(async (kind) => {
          const active = kind === info?.kind;
          const menu = active ? await activeMenu(ctx.services) : await routedMenu(ctx.services, kind);
          return { kind, label: providerGroupName(kind), active, ...menu };
        }),
      );
      const activeGroup = groups.find((g) => g.active);
      return {
        models: activeGroup?.models ?? [],
        defaultModel: activeGroup?.defaultModel ?? "",
        groups,
      };
    }
    if (params.provider !== undefined && params.provider !== ctx.services.providerInfo?.kind) {
      const menu = await routedMenu(ctx.services, params.provider);
      return { models: menu.models, defaultModel: menu.defaultModel };
    }
    const menu = await activeMenu(ctx.services);
    return { models: menu.models, defaultModel: menu.defaultModel };
  },
});
