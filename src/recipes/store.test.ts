import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { recipeFromSession } from "./model";
import { mutateRecipes, readRecipes } from "./store";

describe("recipes/store", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-recipes-"));
    path = join(dir, "recipes.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("missing store reads as an empty list", async () => {
    expect(await readRecipes(path)).toEqual([]);
  });

  test("mutateRecipes writes and reads back valid recipes", async () => {
    const recipe = recipeFromSession("s1", [{ seq: 1, at: "t", kind: "user_message", data: { text: "Do it" } }], {
      id: "r1",
      now: "now",
    });
    await mutateRecipes(path, () => [recipe]);
    expect((await readRecipes(path))[0]?.id).toBe("r1");
  });

  test("corrupt store throws instead of silently losing recipes", async () => {
    await writeFile(path, "{ nope", "utf8");
    await expect(readRecipes(path)).rejects.toThrow("corrupt recipes store");
  });
});

import { mkdtemp as mkdtempPre, rm as rmPre, stat as statPre, writeFile as writeFilePre } from "node:fs/promises";
import { tmpdir as tmpdirPre } from "node:os";
import { join as joinPre } from "node:path";

describe("recipes/store mutate abort", () => {
  test("a transform that throws leaves the store file untouched", async () => {
    const dir = await mkdtempPre(joinPre(tmpdirPre(), "agentic-recipes-abort-"));
    const path = joinPre(dir, "recipes.json");
    try {
      await writeFilePre(path, JSON.stringify([]), "utf8");
      const before = await statPre(path);
      await expect(
        mutateRecipes(path, () => {
          throw new Error("unknown recipe");
        }),
      ).rejects.toThrow("unknown recipe");
      const after = await statPre(path);
      expect(after.mtimeMs).toBe(before.mtimeMs); // never rewritten on a refused mutation
      expect(await readRecipes(path)).toEqual([]);
    } finally {
      await rmPre(dir, { recursive: true, force: true });
    }
  });
});
