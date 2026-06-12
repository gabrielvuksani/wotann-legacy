import { z } from "zod";

import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

/** Turn Stay-available on or off. The choice persists across daemon restarts; the underlying
 * assertion only ever holds while the Mac is on AC power (caffeinate -s semantics), so this
 * can never drain a battery. */
export const method = defineMethod({
  name: "power.update",
  params: z.object({ stayAvailable: z.boolean() }).strict(),
  async handle(params, ctx) {
    const power = ctx.services.power;
    if (power === undefined) throw new RpcInvalidParams("power control is not configured");
    return { ...(await power.setEnabled(params.stayAvailable)) };
  },
});
