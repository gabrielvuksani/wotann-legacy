import { z } from "zod";

import type { Json } from "../../shared/json";
import { defineMethod } from "../method";

// Away Mode (#172 phase 1): the paired phone keeps PORTABLE provider credentials in its
// Keychain so chat keeps working when this Mac is unreachable. Only API-key providers travel:
// a LAN server's URL is useless away from home, and the subscription plan's codex tokens need
// the Mac's refresh machinery. The secrets cross only the established end-to-end-encrypted
// pairing link - the same trust boundary that already lets the phone drive this Mac - and the
// daemon never logs this response.
export const method = defineMethod({
  name: "providers.awayCredentials",
  params: z.object({}).optional(),
  async handle(_params, ctx): Promise<Json> {
    const router = ctx.services.providerRouter;
    if (router === undefined) return { providers: [] };
    const providers: Json[] = [];
    for (const { kind, active } of router.configuredKinds()) {
      const config = router.configFor(kind);
      if (config === null) continue;
      const apiKey = "apiKey" in config ? config.apiKey : undefined;
      if (apiKey === undefined || apiKey.length === 0) continue;
      providers.push({
        kind,
        active,
        apiKey,
        model: "model" in config ? config.model : "",
        ...("baseUrl" in config && config.baseUrl !== undefined ? { baseUrl: config.baseUrl } : {}),
      });
    }
    return { providers };
  },
});
