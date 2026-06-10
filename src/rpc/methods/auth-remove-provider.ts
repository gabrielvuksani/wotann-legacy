import { z } from "zod";

import { describeAuth } from "../../providers/status";
import { describeProviders, readProviderStoreSync, removeProvider, writeProviderStore } from "../../providers/store";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

/**
 * Forget one configured provider (and its stored key). Removing the active one falls back to the
 * signed-in plan; the plan itself cannot be removed here (its credentials are the codex sign-in,
 * managed by sign-out).
 */
export const method = defineMethod({
  name: "auth.removeProvider",
  params: z.object({
    provider: z.enum(["openai-compatible", "gemini", "nvidia", "lmstudio", "ollama"]),
  }),
  async handle(params, ctx) {
    const path = ctx.services.providerChoicePath;
    const auth = ctx.services.auth;
    if (path === undefined || auth === undefined) {
      throw new RpcInvalidParams("provider choice is not available on this daemon");
    }
    const store = readProviderStoreSync(path);
    if (store === null || store.providers[params.provider] === undefined) {
      throw new RpcInvalidParams("that provider isn't set up");
    }
    const next = removeProvider(store, params.provider);
    await writeProviderStore(path, next);
    auth.refresh();
    return {
      providers: describeProviders(next).map((p) => ({ ...p })),
      status: { ...describeAuth(auth.current().info ?? null) },
    };
  },
});
