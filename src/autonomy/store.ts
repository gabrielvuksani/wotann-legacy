import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { personaPatchSchema } from "../persona/load";

const journalRecordSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  title: z.string().min(1),
  summary: z.string(),
  memoryId: z.string().nullable(),
  artifactId: z.string().nullable(),
  ranAt: z.string().min(1),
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
    draftRecipeIds: z.array(z.string()),
    artifactId: z.string().nullable(),
    ranAt: z.string().min(1),
  }).strict().nullable().default(null),
}).strict();

export type JournalRecord = z.infer<typeof journalRecordSchema>;
export type AutonomyState = z.infer<typeof autonomyStateSchema>;
export type SelfImprovementRecord = NonNullable<AutonomyState["latestSelfImprovement"]>;

export const emptyAutonomyState: AutonomyState = {
  lastJournalRunAt: null,
  latestJournal: null,
  lastSelfImprovementRunAt: null,
  latestSelfImprovement: null,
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

export async function writeAutonomyState(path: string, state: AutonomyState): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
  await rename(tmp, path);
}
