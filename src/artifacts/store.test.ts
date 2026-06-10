import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { makeArtifact } from "./model";
import { mutateArtifacts, readArtifacts, writeArtifacts } from "./store";

describe("artifacts/store", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-artifacts-"));
    path = join(dir, "artifacts.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function doc(id: string, title: string) {
    return makeArtifact({ title, content: `${title} body`, sessionId: "s1" }, id, "2026-06-01T10:00:00.000Z");
  }

  test("a missing store reads as an empty list", async () => {
    expect(await readArtifacts(path)).toEqual([]);
  });

  test("a corrupt store throws loudly instead of looking like vanished work", async () => {
    await writeFile(path, "{not json", "utf8");
    await expect(readArtifacts(path)).rejects.toThrow("not valid JSON");
  });

  test("writes round-trip and leave no temp file behind", async () => {
    await writeArtifacts(path, [doc("a1", "Trip plan")]);
    const stored = await readArtifacts(path);
    expect(stored.map((a) => a.id)).toEqual(["a1"]);
    await expect(readFile(`${path}.tmp`, "utf8")).rejects.toThrow();
  });

  test("concurrent mutations are serialized - neither edit is lost", async () => {
    await Promise.all([
      mutateArtifacts(path, (list) => [...list, doc("a1", "First")]),
      mutateArtifacts(path, (list) => [...list, doc("a2", "Second")]),
    ]);
    const stored = await readArtifacts(path);
    expect(stored.map((a) => a.id).sort()).toEqual(["a1", "a2"]);
  });
});
