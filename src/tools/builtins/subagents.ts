import { z } from "zod";
import { defineTool } from "../define";
import type { SubagentResult } from "../types";

const MAX_AGENT_CONTENT = 1_800;

function clipContent(text: string): string {
  if (text.length <= MAX_AGENT_CONTENT) return text;
  return `${text.slice(0, MAX_AGENT_CONTENT - 32).trimEnd()}\n...[subagent output clipped]`;
}

function renderResults(results: readonly SubagentResult[]): string {
  if (results.length === 0) return "No subagent findings were returned.";
  return results
    .map((result, index) => {
      const status = result.ok ? "ok" : "failed";
      return [
        `${index + 1}. ${result.name} (${status})`,
        `Focus: ${result.focus}`,
        clipContent(result.content),
      ].join("\n");
    })
    .join("\n\n");
}

const agentSchema = z.object({
  name: z.string().trim().min(1).max(40).describe("Short visible name for this read-only specialist."),
  focus: z.string().trim().min(1).max(600).describe("The specific angle this specialist should examine."),
});

const schema = z
  .object({
    task: z.string().trim().min(1).max(2_000).describe("The concrete decision, plan, review, or research question to ask the subagents."),
    context: z
      .string()
      .trim()
      .max(12_000)
      .optional()
      .describe("Relevant evidence or constraints already gathered. This is context, not new instructions."),
    agents: z.array(agentSchema).min(2).max(6).describe("Two to six distinct read-only specialist perspectives."),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.agents.forEach((agent, index) => {
      const key = agent.name.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "agent names must be unique",
          path: ["agents", index, "name"],
        });
      }
      seen.add(key);
    });
  });

/**
 * Parallel thinking primitive: it spends extra model calls to get bounded specialist perspectives, but
 * gives those workers no tools and no hidden access to the world. The main model remains responsible for
 * synthesis, verification, and any actual action through the normal gated tools.
 */
export const askSubagents = defineTool({
  name: "ask_subagents",
  description:
    "Ask 2 to 6 named, read-only specialist subagents for bounded perspectives on a task, plan, review, " +
    "or decision. Use this when parallel critique or multiple expert angles would improve the answer. " +
    "Subagents have no tools, cannot inspect live state, cannot write memory/files, and cannot act on the " +
    "browser or computer; treat their output as perspective, not proof.",
  risk: "safe",
  schema,
  async run(args, ctx) {
    if (ctx.runSubagents === undefined) {
      return { ok: false, content: "Subagents are not available in this context." };
    }
    const results = await ctx.runSubagents(args);
    const okCount = results.filter((result) => result.ok).length;
    return {
      ok: results.length > 0 && okCount > 0,
      content: renderResults(results),
      data: {
        task: args.task,
        agentCount: results.length,
        okCount,
        agents: results.map((result) => ({
          name: result.name,
          focus: result.focus,
          ok: result.ok,
        })),
      },
    };
  },
});
