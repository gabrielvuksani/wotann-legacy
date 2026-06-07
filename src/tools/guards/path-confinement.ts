import { lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";

/**
 * Resolve a model-supplied path against the workspace root and guarantee it
 * stays inside. Returns the absolute path on success; throws otherwise.
 *
 * Two deterministic layers, neither of which the model can talk its way past:
 *   1. Lexical - the resolved path must not climb out of the root with `..`.
 *   2. Symlink - if the existing part of the path resolves (via realpath) to a
 *      location outside the canonical root, refuse. A symlink that already lives
 *      inside the workspace must not become a way out, because node:fs follows
 *      symlinks on read/write/rename. The symlink layer is skipped when nothing
 *      on the path exists yet (no link to follow) or the root is not on disk, so
 *      purely lexical callers keep working.
 */
export function confinePath(root: string, requested: string): string {
  const rootAbs = resolve(root);
  const target = resolve(rootAbs, requested);
  if (escapes(rootAbs, target)) throw new Error(`path escapes workspace: ${JSON.stringify(requested)}`);
  assertNoSymlinkEscape(rootAbs, target, requested);
  return target;
}

/** True if `target` climbs out of `from` lexically. `from` itself is allowed (rel === ""). */
function escapes(from: string, target: string): boolean {
  const rel = relative(from, target);
  if (rel === "") return false;
  return rel === ".." || rel.startsWith(".." + "/") || rel.startsWith(".." + "\\") || isAbsolute(rel);
}

/**
 * Resolve symlinks on the existing portion of `target` and re-check containment.
 * A no-op when the root is not on disk or nothing on the path exists yet; a
 * dangling symlink at the target is itself treated as an escape (writing through
 * it would create a file at the link's destination).
 */
function assertNoSymlinkEscape(rootAbs: string, target: string, requested: string): void {
  let rootReal: string;
  try {
    rootReal = realpathSync(rootAbs);
  } catch {
    return; // root not on disk: the lexical guard already applied, nothing to resolve
  }
  const probe = deepestExistingEntry(target);
  if (probe === null) return; // nothing on this path exists yet: no symlink to follow
  let probeReal: string;
  try {
    probeReal = realpathSync(probe);
  } catch {
    throw new Error(`path escapes workspace via symlink: ${JSON.stringify(requested)}`); // dangling symlink
  }
  if (escapes(rootReal, probeReal)) {
    throw new Error(`path escapes workspace via symlink: ${JSON.stringify(requested)}`);
  }
}

/**
 * The deepest ancestor of `p` (including `p` itself) that exists as a filesystem
 * entry, or null if none do. Uses lstat so a symlink counts as existing even when
 * its destination does not.
 */
function deepestExistingEntry(p: string): string | null {
  let probe = p;
  for (;;) {
    try {
      lstatSync(probe);
      return probe;
    } catch {
      const parent = dirname(probe);
      if (parent === probe) return null; // reached the filesystem root
      probe = parent;
    }
  }
}
