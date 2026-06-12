import { z } from "zod";

import { defineMethod } from "../method";

/** The Stay-available state: whether this Mac holds a sleep-prevention assertion so the
 * paired phone can always reach it (#172). Honest when the platform cannot do it at all. */
export const method = defineMethod({
  name: "power.status",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const power = ctx.services.power;
    if (power === undefined) return { available: false, enabled: false, active: false };
    return { ...power.status() };
  },
});
