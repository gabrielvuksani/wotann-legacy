import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { artifactsFileSchema } from "./types";
import type { Artifact } from "./types";

function isMissing(err: unknown): boolean {
  return (
    typeof err === "object" && err !== null && "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

/**
 * Read the artifacts document. A missing file is an empty list (first run); a present file must be
 * valid JSON matching the schema, or this throws - a corrupt store is surfaced loudly rather than
 * silently treated as "no artifacts" (which would look like the user's work vanished).
 */
export async function readArtifacts(path: string): Promise<Artifact[]> {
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
    throw new Error(`corrupt artifacts store ${path}: not valid JSON`);
  }
  return artifactsFileSchema.parse(parsed);
}

/**
 * Write the whole artifacts document atomically: serialize to a temp file in the same directory, then
 * rename over the target. The rename is atomic on a POSIX filesystem, so a reader never sees a
 * half-written file and a crash mid-write can't corrupt the existing store.
 */
export async function writeArtifacts(path: string, artifacts: readonly Artifact[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`; // unique per writer: parallel processes must not clobber each other's staging file
  await writeFile(tmp, JSON.stringify(artifacts, null, 2) + "\n", "utf8");
  await rename(tmp, path);
}

// Per-path mutation lock. The daemon is single-process but concurrent RPC handlers interleave at
// await points; without serialization two edits could both read the old list and the second write
// would clobber the first. Each mutation chains onto the prior one for its path.
const locks = new Map<string, Promise<unknown>>();

function withLock<T>(path: string, task: () => Promise<T>): Promise<T> {
  const prior = locks.get(path) ?? Promise.resolve();
  const run = prior.then(task, task);
  locks.set(path, run.catch(() => undefined));
  return run;
}

/**
 * Read the store, apply a pure transform, and write the result back - all under the per-path lock so
 * concurrent edits can't lose an update. Returns the new list. The transform must be pure.
 */
export function mutateArtifacts(
  path: string,
  transform: (current: readonly Artifact[]) => Artifact[],
): Promise<Artifact[]> {
  return withLock(path, async () => {
    const current = await readArtifacts(path);
    const next = transform(current);
    await writeArtifacts(path, next);
    return next;
  });
}
