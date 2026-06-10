import { z } from "zod";

import { clearProviderChoice } from "../../providers/choice";
import { describeAuth } from "../../providers/status";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

/**
 * Revert to the default sign-in-with-your-plan path: forget the persisted API-key choice and
 * re-resolve (subscription first, then env keys). The status reflects honestly when nothing
 * usable remains, so Settings can route the user back to sign-in.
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
    await clearProviderChoice(path);
    auth.refresh();
    return { ...describeAuth(auth.current().info ?? null) }; // fresh, not a boot snapshot
  },
});
