import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { loadPersona, personaPatchSchema } from "./load";
import type { PersonaPatch } from "./load";

function isMissing(err: unknown): boolean {
  return (
    typeof err === "object" && err !== null && "code" in err &&
    (err as { code?: unknown }).code === "ENOENT"
  );
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

export async function readPersonaPatch(path: string): Promise<PersonaPatch> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    if (isMissing(err)) return {};
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {};
  }
  const result = personaPatchSchema.safeParse(parsed);
  return result.success ? result.data : {};
}

export async function writePersonaPatch(path: string, patch: PersonaPatch): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, JSON.stringify(patch, null, 2) + "\n", "utf8");
  await rename(tmp, path);
}

export async function appendPersonaValues(
  path: string,
  values: readonly string[],
): Promise<{ before: PersonaPatch; after: PersonaPatch; added: readonly string[] }> {
  const before = await readPersonaPatch(path);
  const current = loadPersona(path).soul.values;
  const seen = new Set(current.map(normalize));
  const added = values.map((value) => value.trim()).filter((value) => {
    if (value.length === 0 || value.length > 220) return false;
    const key = normalize(value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (added.length === 0) return { before, after: before, added };
  const after: PersonaPatch = {
    ...before,
    soul: {
      ...(before.soul ?? {}),
      values: [...current, ...added],
    },
  };
  await writePersonaPatch(path, after);
  return { before, after, added };
}
