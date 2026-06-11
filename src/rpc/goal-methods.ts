import { z } from "zod";

import { projectById } from "../projects/model";
import { readProjects } from "../projects/store";
import { RpcInvalidParams } from "./errors";
import type { RpcContext } from "./method";
import { goalCadenceSchema, goalRunModeSchema, goalStatusSchema, goalTriggerSchema } from "../autonomy/goals/types";

export const goalIdSchema = z.string().min(1).max(128);
export const goalRunIdSchema = z.string().min(1).max(128);
export const goalTitleSchema = z.string().trim().min(1).max(120);
export const goalPromptSchema = z.string().trim().min(1).max(4000);
export const goalProjectIdSchema = z.string().trim().min(1).max(128).nullable();

export const goalCreateParamsSchema = z.object({
  title: goalTitleSchema,
  prompt: goalPromptSchema,
  status: goalStatusSchema.optional(),
  cadence: goalCadenceSchema.optional(),
  trigger: goalTriggerSchema.optional(),
  mode: goalRunModeSchema.optional(),
  projectId: goalProjectIdSchema.optional(),
}).strict();

export const goalUpdateParamsSchema = z.object({
  id: goalIdSchema,
  title: goalTitleSchema.optional(),
  prompt: goalPromptSchema.optional(),
  status: goalStatusSchema.optional(),
  cadence: goalCadenceSchema.optional(),
  trigger: goalTriggerSchema.optional(),
  mode: goalRunModeSchema.optional(),
  projectId: goalProjectIdSchema.optional(),
}).strict();

export function requireAutonomyPath(ctx: RpcContext): string {
  const path = ctx.services.autonomyPath;
  if (path === undefined) throw new RpcInvalidParams("autonomy store is not configured");
  return path;
}

export async function validateGoalProject(ctx: RpcContext, projectId: string | null | undefined): Promise<void> {
  if (projectId === undefined || projectId === null) return;
  const path = ctx.services.projectsPath;
  if (path === undefined) throw new RpcInvalidParams("projects store is not configured");
  if (projectById(await readProjects(path), projectId) === undefined) {
    throw new RpcInvalidParams(`unknown project: ${projectId}`);
  }
}
