import { z } from "zod";
import { autonomyModeSchema, mutateAutonomyState } from "../../autonomy/store";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

const paramsSchema = z.object({
  mode: autonomyModeSchema.optional(),
  hourLocal: z.number().int().min(0).max(23).optional(),
  nightBudget: z.number().int().min(1).max(200).optional(),
  autopilotDailyLimit: z.number().int().min(1).max(50).optional(),
}).strict();

/** Update local autonomy settings. The scheduler reads these dynamically, so no restart is required. */
export const method = defineMethod({
  name: "autonomy.updateSettings",
  params: paramsSchema,
  async handle(params, ctx) {
    const path = ctx.services.autonomyPath;
    if (path === undefined) throw new RpcInvalidParams("autonomy store is not configured");
    const next = await mutateAutonomyState(path, (state) => ({
      ...state,
      settings: {
        mode: params.mode ?? state.settings.mode,
        hourLocal: params.hourLocal ?? state.settings.hourLocal,
        nightBudget: params.nightBudget ?? state.settings.nightBudget,
        autopilotDailyLimit: params.autopilotDailyLimit ?? state.settings.autopilotDailyLimit,
      },
    }));
    return { settings: next.settings };
  },
});
