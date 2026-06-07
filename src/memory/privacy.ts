import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

export const memoryLearningSchema = z.enum(["on", "off"]);
export type MemoryLearning = z.infer<typeof memoryLearningSchema>;

export interface MemoryPrivacySettings {
  readonly storage: "local_plaintext";
  readonly sync: "off";
  readonly learning: MemoryLearning;
}

const persistedSchema = z.object({
  learning: memoryLearningSchema.default("on"),
}).strict();

export const defaultMemoryPrivacy: MemoryPrivacySettings = {
  storage: "local_plaintext",
  sync: "off",
  learning: "on",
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
  };
}

export function memoryPrivacyAllowsWrite(settings: MemoryPrivacySettings): boolean {
  return settings.learning === "on";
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
  await writeFile(tmp, JSON.stringify({ learning: settings.learning }, null, 2) + "\n", "utf8");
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
