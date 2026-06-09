import { z } from "zod";

import type { Json } from "../shared/json";
import { defineTool } from "../tools/define";
import type { RegisteredTool } from "../tools/types";
import type { SkillDocument, SkillSummary } from "./discovery";
import { discoverSkills, readSkill } from "./discovery";

const skillScopeSchema = z.enum(["workspace", "user", "all"]).optional();

function listContent(skills: readonly SkillSummary[]): string {
  if (skills.length === 0) return "No local skills found.";
  return skills
    .map((skill) => `${skill.name} (${skill.id})\n${skill.description}\nSource: ${skill.sourceLabel}\nPath: ${skill.path}`)
    .join("\n\n");
}

function summaryJson(skill: SkillSummary): Json {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    path: skill.path,
    bytes: skill.bytes,
    source: skill.source,
    sourceLabel: skill.sourceLabel,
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
    "List local SKILL.md workflows from the workspace and known user skill folders so you can follow reusable instructions before acting.",
  risk: "safe",
  schema: z.object({
    query: z.string().min(1).optional(),
    limit: z.number().int().positive().max(50).optional(),
    scope: skillScopeSchema,
  }),
  async run(args, ctx) {
    const skills = await discoverSkills(ctx.root, args);
    return { ok: true, content: listContent(skills), data: { skills: skills.map(summaryJson) } };
  },
});

export const skillsRead = defineTool({
  name: "skills_read",
  description:
    "Read one local SKILL.md workflow by id from skills_list. Read-only and confined to the workspace or a known user skill folder.",
  risk: "safe",
  schema: z.object({
    id: z.string().min(1),
    maxBytes: z.number().int().positive().max(512 * 1024).optional(),
    scope: skillScopeSchema,
  }),
  async run(args, ctx) {
    const skill = await readSkill(ctx.root, args.id, args.maxBytes, { scope: args.scope });
    if (skill === null) return { ok: false, content: `No local skill found for ${JSON.stringify(args.id)}.` };
    const clipped = skill.truncated ? `${skill.content}\n...[truncated]` : skill.content;
    return {
      ok: true,
      content: `Skill: ${skill.name}\nSource: ${skill.sourceLabel}\nPath: ${skill.path}\n\n${clipped}`,
      data: { skill: documentJson(skill) },
    };
  },
});

export function skillTools(): readonly RegisteredTool[] {
  return [skillsList, skillsRead];
}
