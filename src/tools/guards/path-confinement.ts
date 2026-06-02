import { isAbsolute, relative, resolve } from "node:path";

/**
 * Resolve a model-supplied path against the workspace root and guarantee it
 * stays inside. Returns the absolute path on success; throws otherwise.
 *
 * This is a deterministic guard, not a prompt instruction — the model cannot
 * talk its way past it. (Lexical confinement; a hardened build would also
 * `realpath` to defeat symlink escapes once the target is known to exist.)
 */
export function confinePath(root: string, requested: string): string {
  const rootAbs = resolve(root);
  const target = resolve(rootAbs, requested);
  const rel = relative(rootAbs, target);
  if (rel === "") return target; // the root itself
  if (rel === ".." || rel.startsWith(".." + "/") || rel.startsWith(".." + "\\") || isAbsolute(rel)) {
    throw new Error(`path escapes workspace: ${JSON.stringify(requested)}`);
  }
  return target;
}
