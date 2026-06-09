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
    const skills = await discoverSkills(root, { query: "refund", scope: "workspace" });
    expect(skills).toHaveLength(1);
    expect(skills[0]).toMatchObject({
      id: ".wotann/skills/refund",
      name: "Refund helper",
      description: "Build a careful refund workflow before contacting support.",
      path: ".wotann/skills/refund/SKILL.md",
      source: "workspace",
      sourceLabel: "workspace",
    });
  });

  test("reads one discovered skill by id and keeps it workspace-confined", async () => {
    const root = await seed();
    const skill = await readSkill(root, ".wotann/skills/refund", undefined, { scope: "workspace" });
    expect(skill?.content).toContain("Collect receipt");
    expect(await readSkill(root, "../outside", undefined, { scope: "workspace" })).toBeNull();
  });

  test("can discover and read capped user-level skills by source-prefixed id", async () => {
    const root = await seed();
    const userRoot = await tempRoot();
    await mkdir(join(userRoot, "admin-slayer"), { recursive: true });
    await writeFile(
      join(userRoot, "admin-slayer", "SKILL.md"),
      "# Admin slayer\n\nPrepare evidence and escalation paths before submitting a cancellation request.",
    );

    const opts = {
      scope: "all" as const,
      userRoots: [{ root: userRoot, label: "agents", displayRoot: "~/.agents/skills" }],
    };
    const skills = await discoverSkills(root, { ...opts, query: "cancellation" });
    expect(skills).toContainEqual(expect.objectContaining({
      id: "user/agents/admin-slayer",
      name: "Admin slayer",
      path: "~/.agents/skills/admin-slayer/SKILL.md",
      source: "user",
      sourceLabel: "agents",
    }));
    const skill = await readSkill(root, "user/agents/admin-slayer", undefined, opts);
    expect(skill?.content).toContain("escalation paths");
  });

  test("safe tools list and read reusable workflow instructions", async () => {
    const root = await seed();
    expect(skillTools().map((tool) => tool.name)).toEqual(["skills_list", "skills_read"]);
    const listed = await skillsList.invoke({ query: "research", scope: "workspace" }, { root });
    expect(listed.ok).toBe(true);
    expect(listed.content).toContain("Research pass");
    expect(listed.content).toContain("skills/research");
    expect(listed.content).toContain("Source: workspace");
    const read = await skillsRead.invoke({ id: "skills/research", scope: "workspace" }, { root });
    expect(read.ok).toBe(true);
    expect(read.content).toContain("Compare sources");
  });
});
