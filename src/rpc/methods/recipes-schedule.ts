import { z } from "zod";
import { createGoal } from "../../autonomy/goals/store";
import { goalCadenceSchema, goalRunModeSchema, goalTriggerSchema } from "../../autonomy/goals/types";
import { recipeById, scheduledRecipePrompt } from "../../recipes/model";
import { readRecipes } from "../../recipes/store";
import { RpcInvalidParams } from "../errors";
import { goalProjectIdSchema, goalTitleSchema, requireAutonomyPath, validateGoalProject } from "../goal-methods";
import { defineMethod } from "../method";

const paramsSchema = z.object({
  id: z.string().min(1),
  title: goalTitleSchema.optional(),
  cadence: goalCadenceSchema.optional(),
  trigger: goalTriggerSchema.optional(),
  mode: goalRunModeSchema.optional(),
  projectId: goalProjectIdSchema.optional(),
}).strict();

/** Schedule a saved recipe by turning it into a standing goal. It defaults to prepare mode, so the
 * scheduler creates a read-only continuation unless the user explicitly opts into act mode and enables
 * world-acting autonomy in Settings. */
export const method = defineMethod({
  name: "recipes.schedule",
  params: paramsSchema,
  async handle(params, ctx) {
    const recipesPath = ctx.services.recipesPath;
    if (recipesPath === undefined) throw new RpcInvalidParams("recipes store is not configured");
    await validateGoalProject(ctx, params.projectId);
    const recipe = recipeById(await readRecipes(recipesPath), params.id);
    if (recipe === undefined) throw new RpcInvalidParams(`unknown recipe: ${params.id}`);
    if (recipe.status !== "active") throw new RpcInvalidParams(`recipe is not active: ${params.id}`);
    const mode = params.mode ?? "prepare";
    if (mode === "act" && recipe.preapprovedAt === null) {
      throw new RpcInvalidParams(`recipe is not pre-approved for scheduled action: ${params.id}`);
    }
    const trigger = params.trigger ?? { kind: "schedule" as const };
    const cadence = trigger.kind === "schedule" ? params.cadence ?? "daily" : "manual";
    const goal = await createGoal(requireAutonomyPath(ctx), {
      title: params.title ?? recipe.name,
      prompt: scheduledRecipePrompt(recipe),
      cadence,
      trigger,
      mode,
      projectId: params.projectId,
      recipeId: recipe.id,
    }, new Date().toISOString());
    return { goal, recipeId: recipe.id, preapprovedAt: recipe.preapprovedAt };
  },
});
