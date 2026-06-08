import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

import type { MemoryStore } from "./types";

export const memoryLearningSchema = z.enum(["on", "review", "off"]);
export type MemoryLearning = z.infer<typeof memoryLearningSchema>;
export const memoryRetentionDaysSchema = z.number().int().min(1).max(3650).nullable();
export type MemoryRetentionDays = z.infer<typeof memoryRetentionDaysSchema>;

export interface MemoryPrivacySettings {
  readonly storage: "local_plaintext";
  readonly sync: "off";
  readonly learning: MemoryLearning;
  /** Number of days to keep memories; null means keep forever. */
  readonly retentionDays: MemoryRetentionDays;
}

const persistedSchema = z.object({
  learning: memoryLearningSchema.default("on"),
  retentionDays: memoryRetentionDaysSchema.default(null),
}).strict();

export const defaultMemoryPrivacy: MemoryPrivacySettings = {
  storage: "local_plaintext",
  sync: "off",
  learning: "on",
  retentionDays: null,
};

function isMissing(err: unknown): boolean {
  return (
    typeof err === "object" && err !== null && "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

function materialize(input: z.infer<typeof persistedSchema>): MemoryPrivacySettings {
  return {
    storage: "local_plaintext",
    sync: "off",
    learning: input.learning,
    retentionDays: input.retentionDays,
  };
}

export function memoryPrivacyAllowsWrite(settings: MemoryPrivacySettings): boolean {
  return settings.learning === "on";
}

export function memoryPrivacyAllowsCapture(settings: MemoryPrivacySettings): boolean {
  return settings.learning !== "off";
}

export function memoryPrivacyRequiresReview(settings: MemoryPrivacySettings): boolean {
  return settings.learning === "review";
}

export function memoryRetentionCutoffIso(settings: MemoryPrivacySettings, now = new Date()): string | null {
  if (settings.retentionDays === null) return null;
  return new Date(now.getTime() - settings.retentionDays * 24 * 60 * 60 * 1000).toISOString();
}

export function pruneMemoryForPrivacy(
  store: MemoryStore | undefined,
  settings: MemoryPrivacySettings,
  now = new Date(),
): number {
  if (store === undefined) return 0;
  const cutoff = memoryRetentionCutoffIso(settings, now);
  return cutoff === null ? 0 : store.pruneOlderThan(cutoff);
}

export async function readMemoryPrivacy(path: string): Promise<MemoryPrivacySettings> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if (isMissing(err)) return defaultMemoryPrivacy;
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`corrupt memory privacy store ${path}: not valid JSON`);
  }
  return materialize(persistedSchema.parse(parsed));
}

export async function writeMemoryPrivacy(path: string, settings: MemoryPrivacySettings): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(
    tmp,
    JSON.stringify({ learning: settings.learning, retentionDays: settings.retentionDays }, null, 2) + "\n",
    "utf8",
  );
  await rename(tmp, path);
}

const locks = new Map<string, Promise<unknown>>();

function withLock<T>(path: string, task: () => Promise<T>): Promise<T> {
  const prior = locks.get(path) ?? Promise.resolve();
  const run = prior.then(task, task);
  locks.set(path, run.catch(() => undefined));
  return run;
}

export function mutateMemoryPrivacy(
  path: string,
  transform: (current: MemoryPrivacySettings) => MemoryPrivacySettings | Promise<MemoryPrivacySettings>,
): Promise<MemoryPrivacySettings> {
  return withLock(path, async () => {
    const current = await readMemoryPrivacy(path);
    const next = await transform(current);
    await writeMemoryPrivacy(path, next);
    return next;
  });
}
