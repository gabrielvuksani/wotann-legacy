import { z } from "zod";

import { describeAuth } from "../../providers/status";
import { PLAN_KIND, readProviderStoreSync, setActiveProvider, writeProviderStore } from "../../providers/store";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

/**
 * Make the signed-in plan the active provider again. Every configured API key and local server
 * STAYS in the store, so switching back later is one tap - only `active` moves. The status
 * reflects honestly when no plan is signed in, so Settings can route the user to sign-in.
 */
export const method = defineMethod({
  name: "auth.usePlan",
  params: z.object({}),
  async handle(_params, ctx) {
    const path = ctx.services.providerChoicePath;
    const auth = ctx.services.auth;
    if (path === undefined || auth === undefined) {
      throw new RpcInvalidParams("provider choice is not available on this daemon");
    }
    const store = setActiveProvider(readProviderStoreSync(path), PLAN_KIND);
    if (store !== null) await writeProviderStore(path, store);
    auth.refresh();
    return { ...describeAuth(auth.current().info ?? null) }; // fresh, not a boot snapshot
  },
});
