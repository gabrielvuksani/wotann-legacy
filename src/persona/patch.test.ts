import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_PERSONA } from "./defaults";
import { loadPersona } from "./load";
import { appendPersonaValues, readPersonaPatch } from "./patch";

describe("persona patch helpers", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-persona-patch-"));
    path = join(dir, "persona.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("appends new persona values with before and after snapshots", async () => {
    const patch = await appendPersonaValues(path, ["Keep briefings concrete."]);

    expect(patch.before).toEqual({});
    expect(patch.added).toEqual(["Keep briefings concrete."]);
    expect(patch.after.soul?.values).toEqual([...DEFAULT_PERSONA.soul.values, "Keep briefings concrete."]);
    expect(loadPersona(path).soul.values).toContain("Keep briefings concrete.");
  });

  test("dedupes existing values and leaves the patch unchanged", async () => {
    await appendPersonaValues(path, ["Keep briefings concrete."]);
    const patch = await appendPersonaValues(path, [" Keep briefings concrete. "]);

    expect(patch.added).toEqual([]);
    expect(loadPersona(path).soul.values.filter((value) => value === "Keep briefings concrete.")).toHaveLength(1);
  });

  test("malformed patch files read as an empty patch", async () => {
    await writeFile(path, "{not-json", "utf8");

    expect(await readPersonaPatch(path)).toEqual({});
  });
});
