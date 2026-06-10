import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { recipesFileSchema } from "./types";
import type { Recipe } from "./types";

function isMissing(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "ENOENT";
}

export async function readRecipes(path: string): Promise<Recipe[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`corrupt recipes store ${path}: not valid JSON`);
  }
  return recipesFileSchema.parse(parsed);
}

export async function writeRecipes(path: string, recipes: readonly Recipe[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`; // unique per writer: parallel processes must not clobber each other's staging file
  await writeFile(tmp, JSON.stringify(recipes, null, 2) + "\n", "utf8");
  await rename(tmp, path);
}

const locks = new Map<string, Promise<unknown>>();

function withLock<T>(path: string, task: () => Promise<T>): Promise<T> {
  const prior = locks.get(path) ?? Promise.resolve();
  const run = prior.then(task, task);
  locks.set(path, run.catch(() => undefined));
  return run;
}

export function mutateRecipes(path: string, transform: (current: readonly Recipe[]) => Recipe[]): Promise<Recipe[]> {
  return withLock(path, async () => {
    const current = await readRecipes(path);
    const next = transform(current);
    await writeRecipes(path, next);
    return next;
  });
}
