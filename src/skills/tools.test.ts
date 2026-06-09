import { describe, expect, test, afterEach } from "bun:test";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { discoverSkills, readSkill } from "./discovery";
import { skillsList, skillsRead, skillTools } from "./tools";

const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "wotann-skills-"));
  roots.push(dir);
  return dir;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe("skills discovery tools", () => {
  async function seed(): Promise<string> {
    const root = await tempRoot();
    await mkdir(join(root, ".wotann", "skills", "refund"), { recursive: true });
    await mkdir(join(root, "skills", "research"), { recursive: true });
    await writeFile(
      join(root, ".wotann", "skills", "refund", "SKILL.md"),
      [
        "---",
        "name: Refund helper",
        "description: Build a careful refund workflow before contacting support.",
        "---",
        "",
        "# Refund helper",
        "",
        "Collect receipt, policy, deadline, and desired outcome before drafting.",
      ].join("\n"),
    );
    await writeFile(
      join(root, "skills", "research", "SKILL.md"),
      "# Research pass\n\nCompare sources before writing a recommendation.",
    );
    return root;
  }

  test("discovers local SKILL.md files with frontmatter summaries", async () => {
    const root = await seed();
    const skills = await discoverSkills(root, { query: "refund" });
    expect(skills).toHaveLength(1);
    expect(skills[0]).toMatchObject({
      id: ".wotann/skills/refund",
      name: "Refund helper",
      description: "Build a careful refund workflow before contacting support.",
      path: ".wotann/skills/refund/SKILL.md",
    });
  });

  test("reads one discovered skill by id and keeps it workspace-confined", async () => {
    const root = await seed();
    const skill = await readSkill(root, ".wotann/skills/refund");
    expect(skill?.content).toContain("Collect receipt");
    expect(await readSkill(root, "../outside")).toBeNull();
  });

  test("safe tools list and read reusable workflow instructions", async () => {
    const root = await seed();
    expect(skillTools().map((tool) => tool.name)).toEqual(["skills_list", "skills_read"]);
    const listed = await skillsList.invoke({ query: "research" }, { root });
    expect(listed.ok).toBe(true);
    expect(listed.content).toContain("Research pass");
    expect(listed.content).toContain("skills/research");
    const read = await skillsRead.invoke({ id: "skills/research" }, { root });
    expect(read.ok).toBe(true);
    expect(read.content).toContain("Compare sources");
  });
});
