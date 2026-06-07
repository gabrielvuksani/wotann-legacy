import { z } from "zod";
import { mutateAutonomyState } from "../../autonomy/store";
import { writePersonaPatch } from "../../persona/patch";
import { RpcInvalidParams } from "../errors";
import { defineMethod } from "../method";

/** Revert the persona patch from the latest self-improvement run, if it has not already been reverted. */
export const method = defineMethod({
  name: "persona.revertLatest",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const autonomyPath = ctx.services.autonomyPath;
    const personaPath = ctx.services.personaPath;
    if (autonomyPath === undefined) throw new RpcInvalidParams("autonomy store is not configured");
    if (personaPath === undefined) throw new RpcInvalidParams("persona store is not configured");
    const revertedAt = new Date().toISOString();
    let reverted = false;
    const next = await mutateAutonomyState(autonomyPath, async (state) => {
      const improvement = state.latestSelfImprovement;
      if (
        improvement === null ||
        improvement.personaPatchBefore === null ||
        improvement.personaPatchAfter === null ||
        improvement.personaPatchRevertedAt !== null
      ) {
        return state;
      }
      await writePersonaPatch(personaPath, improvement.personaPatchBefore);
      reverted = true;
      return {
        ...state,
        latestSelfImprovement: {
          ...improvement,
          personaPatchRevertedAt: revertedAt,
        },
      };
    });
    return { reverted, improvement: next.latestSelfImprovement };
  },
});
