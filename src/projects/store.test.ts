import { test, expect, describe, beforeEach, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readProjects, writeProjects, mutateProjects } from "./store";
import { addProject, makeProject } from "./model";

describe("projects/store (durable JSON document)", () => {
  let dir: string;
  let path: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "agentic-projects-"));
    path = join(dir, "projects.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("a missing file reads as an empty list", async () => {
    expect(await readProjects(path)).toEqual([]);
  });

  test("write then read round-trips the projects", async () => {
    const p = makeProject({ name: "Lisbon trip", instructions: "quiet areas" }, [], "p1", "2026-06-04T00:00:00.000Z");
    await writeProjects(path, [p]);
    const read = await readProjects(path);
    expect(read).toEqual([p]);
  });

  test("a corrupt file throws instead of silently losing every project", async () => {
    await writeFile(path, "{ not json", "utf8");
    await expect(readProjects(path)).rejects.toThrow();
  });

  test("a schema-invalid document throws (honest failure, not a silent empty list)", async () => {
    await writeFile(path, JSON.stringify([{ id: "p1" }]), "utf8"); // missing required fields
    await expect(readProjects(path)).rejects.toThrow();
  });

  test("writing leaves no stray temp file behind (atomic rename)", async () => {
    await writeProjects(path, []);
    const names = await readdir(dir);
    expect(names).toEqual(["projects.json"]);
  });

  test("mutateProjects serializes concurrent writers so no update is lost", async () => {
    const now = "2026-06-04T00:00:00.000Z";
    await Promise.all(
      Array.from({ length: 6 }, (_unused, i) =>
        mutateProjects(path, (list) => addProject(list, makeProject({ name: `P${i}` }, list, `p${i}`, now))),
      ),
    );
    const read = await readProjects(path);
    expect(read).toHaveLength(6);
    expect(new Set(read.map((p) => p.id)).size).toBe(6); // all distinct, none clobbered
  });

  test("mutateProjects returns the new list it wrote", async () => {
    const now = "2026-06-04T00:00:00.000Z";
    const result = await mutateProjects(path, (list) =>
      addProject(list, makeProject({ name: "One" }, list, "p1", now)),
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.name).toBe("One");
  });
});
