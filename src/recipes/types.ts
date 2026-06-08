import { z } from "zod";

export const recipeRunRecordSchema = z.object({
  sessionId: z.string().min(1),
  ranAt: z.string().min(1),
}).strict();

export const recipeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  status: z.enum(["draft", "active"]).default("active"),
  sourceSessionId: z.string(),
  prompt: z.string().min(1),
  steps: z.array(z.string()),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  runCount: z.number().int().nonnegative(),
  lastRunAt: z.string().nullable(),
  runs: z.array(recipeRunRecordSchema).default([]),
  preapprovedAt: z.string().nullable().default(null),
}).strict();

export const recipesFileSchema = z.array(recipeSchema);

export type Recipe = Readonly<z.infer<typeof recipeSchema>>;
export type RecipeRunRecord = Readonly<z.infer<typeof recipeRunRecordSchema>>;

export const recipeShareSchema = z.object({
  type: z.literal("wotann.recipe"),
  version: z.literal(1),
  name: z.string().min(1).max(120),
  description: z.string().max(1000),
  prompt: z.string().min(1).max(20_000),
  steps: z.array(z.string().min(1).max(500)).min(1).max(200),
}).strict();

export type RecipeShare = Readonly<z.infer<typeof recipeShareSchema>>;
