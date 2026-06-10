import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { projectsFileSchema } from "./types";
import type { Project } from "./types";

function isMissing(err: unknown): boolean {
  return (
    typeof err === "object" && err !== null && "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

/**
 * Read the projects document. A missing file is an empty list (first run); a present file must
 * be valid JSON matching the schema, or this throws - a corrupt store is surfaced loudly rather
 * than silently treated as "no projects" (which would look like the user's projects vanished).
 */
export async function readProjects(path: string): Promise<Project[]> {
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
    throw new Error(`corrupt projects store ${path}: not valid JSON`);
  }
  return projectsFileSchema.parse(parsed);
}

/**
 * Write the whole projects document atomically: serialize to a temp file in the same directory,
 * then rename over the target. The rename is atomic on a POSIX filesystem, so a reader never sees
 * a half-written file and a crash mid-write can't corrupt the existing store.
 */
export async function writeProjects(path: string, projects: readonly Project[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`; // unique per writer: parallel processes must not clobber each other's staging file
  await writeFile(tmp, JSON.stringify(projects, null, 2) + "\n", "utf8");
  await rename(tmp, path);
}

// Per-path mutation lock. The daemon is single-process but concurrent RPC handlers interleave at
// await points; without serialization two creates could both read the old list and the second
// write would clobber the first. Each mutation chains onto the prior one for its path.
const locks = new Map<string, Promise<unknown>>();

function withLock<T>(path: string, task: () => Promise<T>): Promise<T> {
  const prior = locks.get(path) ?? Promise.resolve();
  const run = prior.then(task, task); // run regardless of whether the prior task resolved or rejected
  locks.set(
    path,
    run.catch(() => undefined), // the lock chain must not stay rejected; callers see their own error
  );
  return run;
}

/**
 * Read the store, apply a pure transform, and write the result back - all under the per-path lock
 * so concurrent mutations can't lose an update. Returns the new list. The transform must be pure
 * (it receives the current list and returns the next one); all I/O lives here.
 */
export function mutateProjects(
  path: string,
  transform: (current: readonly Project[]) => Project[],
): Promise<Project[]> {
  return withLock(path, async () => {
    const current = await readProjects(path);
    const next = transform(current);
    await writeProjects(path, next);
    return next;
  });
}
