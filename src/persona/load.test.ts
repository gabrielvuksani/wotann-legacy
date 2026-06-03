import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadPersona } from "./load";
import { DEFAULT_PERSONA } from "./defaults";

describe("persona/load", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-persona-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("no file -> the default persona", () => {
    expect(loadPersona(join(dir, "nope.json"))).toEqual(DEFAULT_PERSONA);
  });

  test("a partial override is merged over the defaults", async () => {
    const path = join(dir, "persona.json");
    await writeFile(path, JSON.stringify({ identity: { name: "Ada" } }), "utf8");
    const p = loadPersona(path);
    expect(p.identity.name).toBe("Ada");
    expect(p.identity.role).toBe(DEFAULT_PERSONA.identity.role); // unspecified -> default
    expect(p.voice.tone).toBe(DEFAULT_PERSONA.voice.tone);
  });

  test("a malformed file falls back to defaults (never crashes a turn)", async () => {
    const path = join(dir, "bad.json");
    await writeFile(path, "{ not valid json", "utf8");
    expect(loadPersona(path)).toEqual(DEFAULT_PERSONA);
  });

  test("a wrong-shaped file falls back to defaults", async () => {
    const path = join(dir, "wrong.json");
    await writeFile(path, JSON.stringify({ identity: { name: 42 } }), "utf8");
    expect(loadPersona(path)).toEqual(DEFAULT_PERSONA);
  });

  test("an override can replace the values list", async () => {
    const path = join(dir, "p.json");
    await writeFile(path, JSON.stringify({ soul: { values: ["Be brief."] } }), "utf8");
    expect(loadPersona(path).soul.values).toEqual(["Be brief."]);
  });
});
