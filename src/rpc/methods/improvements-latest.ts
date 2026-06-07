import { z } from "zod";
import { defineMethod } from "../method";
import { readAutonomyState } from "../../autonomy/store";

/** Return the latest local self-improvement run, if the daemon has one. Read-only. */
export const method = defineMethod({
  name: "improvements.latest",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const path = ctx.services.autonomyPath;
    if (path === undefined) return { improvement: null };
    const state = await readAutonomyState(path);
    return { improvement: state.latestSelfImprovement };
  },
});
