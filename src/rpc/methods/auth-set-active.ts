import { z } from "zod";

import { describeAuth } from "../../providers/status";
import { describeProviders, readProviderStoreSync, setActiveProvider, writeProviderStore } from "../../providers/store";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

/**
 * One-tap switch among ALREADY-configured providers (the plan is always switchable). Nothing is
 * forgotten - only `active` moves - and the daemon adopts the switch live, no restart.
 */
export const method = defineMethod({
  name: "auth.setActive",
  params: z.object({
    provider: z.enum(["chatgpt-subscription", "openai-compatible", "gemini", "nvidia", "lmstudio", "ollama"]),
  }),
  async handle(params, ctx) {
    const path = ctx.services.providerChoicePath;
    const auth = ctx.services.auth;
    if (path === undefined || auth === undefined) {
      throw new RpcInvalidParams("provider choice is not available on this daemon");
    }
    const store = setActiveProvider(readProviderStoreSync(path), params.provider);
    if (store === null) {
      throw new RpcInvalidParams("that provider isn't set up yet - add it with an API key or local server first");
    }
    await writeProviderStore(path, store);
    auth.refresh();
    return {
      providers: describeProviders(store).map((p) => ({ ...p })),
      status: { ...describeAuth(auth.current().info ?? null) },
    };
  },
});
