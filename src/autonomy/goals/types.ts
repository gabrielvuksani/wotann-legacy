import { z } from "zod";

export const goalStatusSchema = z.enum(["active", "paused"]);
export const goalCadenceSchema = z.enum(["manual", "daily", "weekdays", "weekends", "weekly"]);
export const goalRunModeSchema = z.enum(["prepare", "act"]);
export const goalRunSourceSchema = z.enum(["scheduler", "trigger", "rpc"]);
export const goalRunAccessLevelSchema = z.enum(["read", "full", "autopilot"]);
export const goalRunOutcomeSchema = z.enum(["running", "completed", "blocked", "failed"]);
export const goalTriggerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("schedule") }).strict(),
  z.object({
    kind: z.literal("file_change"),
    path: z.string().trim().min(1).max(500),
    settleSeconds: z.number().int().min(0).max(3600).default(5),
  }).strict(),
  z.object({
    kind: z.literal("app_event"),
    event: z.string().trim().min(1).max(200),
  }).strict(),
]).default({ kind: "schedule" });

export const autonomyGoalSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(120),
  prompt: z.string().min(1).max(4000),
  status: goalStatusSchema.default("active"),
  cadence: goalCadenceSchema.default("daily"),
  trigger: goalTriggerSchema,
  mode: goalRunModeSchema.default("prepare"),
  projectId: z.string().min(1).max(128).nullable().default(null),
  recipeId: z.string().min(1).max(128).nullable().default(null),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  lastRunAt: z.string().min(1).nullable().default(null),
  lastSessionId: z.string().min(1).nullable().default(null),
  runCount: z.number().int().min(0).default(0),
}).strict();

export const autonomyGoalRunSchema = z.object({
  id: z.string().min(1),
  goalId: z.string().min(1),
  goalTitle: z.string().min(1).max(120),
  sessionId: z.string().min(1),
  mode: goalRunModeSchema,
  cadence: goalCadenceSchema,
  trigger: goalTriggerSchema,
  source: goalRunSourceSchema,
  accessLevel: goalRunAccessLevelSchema,
  resumedRunId: z.string().min(1).nullable().default(null),
  outcome: goalRunOutcomeSchema.default("completed"),
  finishedAt: z.string().min(1).nullable().default(null),
  note: z.string().max(500).default(""),
  ranAt: z.string().min(1),
  reviewedAt: z.string().min(1).nullable().default(null),
}).strict();

export type GoalStatus = z.infer<typeof goalStatusSchema>;
export type GoalCadence = z.infer<typeof goalCadenceSchema>;
export type GoalTrigger = z.infer<typeof goalTriggerSchema>;
export type GoalTriggerInput = z.input<typeof goalTriggerSchema>;
export type GoalRunMode = z.infer<typeof goalRunModeSchema>;
export type GoalRunSource = z.infer<typeof goalRunSourceSchema>;
export type GoalRunAccessLevel = z.infer<typeof goalRunAccessLevelSchema>;
export type GoalRunOutcome = z.infer<typeof goalRunOutcomeSchema>;
export type AutonomyGoal = z.infer<typeof autonomyGoalSchema>;
export type AutonomyGoalRun = z.infer<typeof autonomyGoalRunSchema>;
