import { z } from "zod";
import { mergeAllowlists, readBrowserAllowlist } from "../../browser/allowlist-store";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

/** Return configured + user-managed browser hosts that the default-deny browser may open. */
export const method = defineMethod({
  name: "browser.allowlist",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const path = ctx.services.browserAllowlistPath;
    if (path === undefined) throw new RpcInvalidParams("browser allowlist store is not configured");
    const configured = ctx.services.browserDefaultAllowlist ?? [];
    const user = (await readBrowserAllowlist(path)).hosts;
    return { allowlist: { configured, user, effective: mergeAllowlists(configured, user) } };
  },
});
