import { z } from "zod";

export const recipeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  status: z.enum(["draft", "active"]).default("active"),
  sourceSessionId: z.string().min(1),
  prompt: z.string().min(1),
  steps: z.array(z.string()),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  runCount: z.number().int().nonnegative(),
  lastRunAt: z.string().nullable(),
}).strict();

export const recipesFileSchema = z.array(recipeSchema);

export type Recipe = Readonly<z.infer<typeof recipeSchema>>;
