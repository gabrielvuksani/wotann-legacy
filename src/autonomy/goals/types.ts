import { z } from "zod";

export const goalStatusSchema = z.enum(["active", "paused"]);
export const goalCadenceSchema = z.enum(["manual", "daily", "weekdays", "weekends", "weekly"]);
export const goalRunModeSchema = z.enum(["prepare", "act"]);

export const autonomyGoalSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(120),
  prompt: z.string().min(1).max(4000),
  status: goalStatusSchema.default("active"),
  cadence: goalCadenceSchema.default("daily"),
  mode: goalRunModeSchema.default("prepare"),
  projectId: z.string().min(1).max(128).nullable().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  lastRunAt: z.string().min(1).nullable().default(null),
  lastSessionId: z.string().min(1).nullable().default(null),
  runCount: z.number().int().min(0).default(0),
}).strict();

export type GoalStatus = z.infer<typeof goalStatusSchema>;
export type GoalCadence = z.infer<typeof goalCadenceSchema>;
export type GoalRunMode = z.infer<typeof goalRunModeSchema>;
export type AutonomyGoal = z.infer<typeof autonomyGoalSchema>;
