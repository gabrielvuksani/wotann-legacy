import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { personaPatchSchema } from "../persona/load";
import { autonomyGoalRunSchema, autonomyGoalSchema } from "./goals/types";

export const autonomyModeSchema = z.enum(["off", "journal", "on", "autopilot"]);

export const autonomySettingsSchema = z.object({
  mode: autonomyModeSchema.default("off"),
  hourLocal: z.number().int().min(0).max(23).default(6),
  nightBudget: z.number().int().min(1).max(200).default(40),
  autopilotDailyLimit: z.number().int().min(1).max(50).default(6),
}).strict();

const journalRecordSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  title: z.string().min(1),
  summary: z.string(),
  memoryId: z.string().nullable(),
  artifactId: z.string().nullable(),
  ranAt: z.string().min(1),
}).strict();

const appEventRecordSchema = z.object({
  id: z.string().min(1),
  event: z.string().min(1).max(200),
  observedAt: z.string().min(1),
  seenCount: z.number().int().min(1).default(1),
}).strict();

const autonomyStateSchema = z.object({
  lastJournalRunAt: z.string().nullable().default(null),
  latestJournal: journalRecordSchema.nullable().default(null),
  lastSelfImprovementRunAt: z.string().nullable().default(null),
  latestSelfImprovement: z.object({
    id: z.string().min(1),
    sessionId: z.string().min(1),
    title: z.string().min(1),
    summary: z.string(),
    appliedMemoryIds: z.array(z.string()),
    personaPatchBefore: personaPatchSchema.nullable(),
    personaPatchAfter: personaPatchSchema.nullable(),
    personaPatchRevertedAt: z.string().nullable().default(null),
    draftRecipeIds: z.array(z.string()),
    artifactId: z.string().nullable(),
    ranAt: z.string().min(1),
  }).strict().nullable().default(null),
  settings: autonomySettingsSchema.default({
    mode: "off",
    hourLocal: 6,
    nightBudget: 40,
    autopilotDailyLimit: 6,
  }),
  goals: z.array(autonomyGoalSchema).default([]),
  goalRuns: z.array(autonomyGoalRunSchema).default([]),
  appEvents: z.array(appEventRecordSchema).default([]),
}).strict();

export type JournalRecord = z.infer<typeof journalRecordSchema>;
export type AppEventRecord = z.infer<typeof appEventRecordSchema>;
export type AutonomyMode = z.infer<typeof autonomyModeSchema>;
export type AutonomySettings = z.infer<typeof autonomySettingsSchema>;
export type AutonomyStateInput = z.input<typeof autonomyStateSchema>;
export type AutonomyState = z.infer<typeof autonomyStateSchema>;
export type SelfImprovementRecord = NonNullable<AutonomyState["latestSelfImprovement"]>;

export const defaultAutonomySettings: AutonomySettings = {
  mode: "off",
  hourLocal: 6,
  nightBudget: 40,
  autopilotDailyLimit: 6,
};

export const emptyAutonomyState: AutonomyState = {
  lastJournalRunAt: null,
  latestJournal: null,
  lastSelfImprovementRunAt: null,
  latestSelfImprovement: null,
  settings: defaultAutonomySettings,
  goals: [],
  goalRuns: [],
  appEvents: [],
};

function isMissing(err: unknown): boolean {
  return (
    typeof err === "object" && err !== null && "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

export async function readAutonomyState(path: string): Promise<AutonomyState> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if (isMissing(err)) return emptyAutonomyState;
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`corrupt autonomy store ${path}: not valid JSON`);
  }
  return autonomyStateSchema.parse(parsed);
}

export async function writeAutonomyState(path: string, state: AutonomyStateInput): Promise<void> {
  const parsed = autonomyStateSchema.parse(state);
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`; // unique per writer: parallel processes must not clobber each other's staging file
  await writeFile(tmp, JSON.stringify(parsed, null, 2) + "\n", "utf8");
  await rename(tmp, path);
}

const locks = new Map<string, Promise<unknown>>();

function withLock<T>(path: string, task: () => Promise<T>): Promise<T> {
  const prior = locks.get(path) ?? Promise.resolve();
  const run = prior.then(task, task);
  locks.set(path, run.catch(() => undefined));
  return run;
}

export function mutateAutonomyState(
  path: string,
  transform: (current: AutonomyState) => AutonomyState | Promise<AutonomyState>,
): Promise<AutonomyState> {
  return withLock(path, async () => {
    const current = await readAutonomyState(path);
    const next = await transform(current);
    await writeAutonomyState(path, next);
    return next;
  });
}
