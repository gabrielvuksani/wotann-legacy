import { z } from "zod";
import { readAutonomyState } from "../../autonomy/store";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

/** Return the local autonomy settings that govern scheduled journal and self-improvement runs. */
export const method = defineMethod({
  name: "autonomy.settings",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const path = ctx.services.autonomyPath;
    if (path === undefined) throw new RpcInvalidParams("autonomy store is not configured");
    const state = await readAutonomyState(path);
    return { settings: state.settings };
  },
});
