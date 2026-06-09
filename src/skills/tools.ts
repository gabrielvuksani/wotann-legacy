import { z } from "zod";

import type { Json } from "../shared/json";
import { defineTool } from "../tools/define";
import type { RegisteredTool } from "../tools/types";
import type { SkillDocument, SkillSummary } from "./discovery";
import { discoverSkills, readSkill } from "./discovery";

function listContent(skills: Awaited<ReturnType<typeof discoverSkills>>): string {
  if (skills.length === 0) return "No local skills found.";
  return skills
    .map((skill) => `${skill.name} (${skill.id})\n${skill.description}\nPath: ${skill.path}`)
    .join("\n\n");
}

function summaryJson(skill: SkillSummary): Json {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    path: skill.path,
    bytes: skill.bytes,
  };
}

function documentJson(skill: SkillDocument): Json {
  return {
    ...summaryJson(skill) as Record<string, Json>,
    content: skill.content,
    truncated: skill.truncated,
  };
}

export const skillsList = defineTool({
  name: "skills_list",
  description:
    "List local SKILL.md workflows in the workspace so you can follow reusable instructions before acting.",
  risk: "safe",
  schema: z.object({
    query: z.string().min(1).optional(),
    limit: z.number().int().positive().max(50).optional(),
  }),
  async run(args, ctx) {
    const skills = await discoverSkills(ctx.root, args);
    return { ok: true, content: listContent(skills), data: { skills: skills.map(summaryJson) } };
  },
});

export const skillsRead = defineTool({
  name: "skills_read",
  description:
    "Read one local SKILL.md workflow by id from skills_list. Read-only and confined to the workspace.",
  risk: "safe",
  schema: z.object({
    id: z.string().min(1),
    maxBytes: z.number().int().positive().max(512 * 1024).optional(),
  }),
  async run(args, ctx) {
    const skill = await readSkill(ctx.root, args.id, args.maxBytes);
    if (skill === null) return { ok: false, content: `No local skill found for ${JSON.stringify(args.id)}.` };
    const clipped = skill.truncated ? `${skill.content}\n...[truncated]` : skill.content;
    return {
      ok: true,
      content: `Skill: ${skill.name}\nPath: ${skill.path}\n\n${clipped}`,
      data: { skill: documentJson(skill) },
    };
  },
});

export function skillTools(): readonly RegisteredTool[] {
  return [skillsList, skillsRead];
}
