import { z } from "zod";

import { describeAuth } from "../../providers/status";
import { describeProviders, readProviderStoreSync } from "../../providers/store";
import { defineMethod } from "../method";

/**
 * Every provider the user has configured (non-secret: kind, model, base URL, which is active),
 * plus the live auth status. Keys never leave the daemon. Settings renders this as the provider
 * list with one-tap switching.
 */
export const method = defineMethod({
  name: "auth.providers",
  params: z.object({}),
  handle(_params, ctx) {
    const path = ctx.services.providerChoicePath;
    const store = path !== undefined ? readProviderStoreSync(path) : null;
    return {
      providers: describeProviders(store).map((p) => ({ ...p })),
      status: { ...describeAuth(ctx.services.auth?.current().info ?? null) },
    };
  },
});
