import { z } from "zod";
import { defineTool } from "../define";

/**
 * Build a side-by-side comparison TABLE the user reviews in the Canvas, instead of a paragraph. The
 * agent supplies the column headers and a row of short cells for each option; we store it as a
 * "comparison" artifact whose content is the structured JSON the app renders as a table. Safe: it just
 * creates an in-app artifact (reversible, nothing leaves the machine). Distinct from update_artifact,
 * which edits the open document; this CREATES a new structured artifact.
 */
export const makeComparison = defineTool({
  name: "make_comparison",
  description:
    "Build a side-by-side comparison table for the user to review in the Canvas. Use this when they " +
    "ask to compare options (products, plans, places, choices). Provide the column headers and, for " +
    "each option, a row with one short cell per column (the first column is the option's name). Keep " +
    "cells short - a few words. Prefer this over describing the comparison in prose.",
  risk: "safe",
  schema: z.object({
    title: z.string().max(120).optional(),
    columns: z.array(z.string().min(1).max(60)).min(2).max(8),
    rows: z.array(z.array(z.string().max(200)).min(2).max(8)).min(1).max(24),
  }),
  async run(args, ctx) {
    if (!ctx.createArtifact) {
      return { ok: false, content: "Comparisons are not available here." };
    }
    const width = args.columns.length;
    const mismatch = args.rows.findIndex((row) => row.length !== width);
    if (mismatch !== -1) {
      return {
        ok: false,
        content: `Row ${mismatch + 1} has ${args.rows[mismatch]?.length} cells but there are ${width} columns. Each row needs exactly one cell per column.`,
      };
    }
    const title = args.title?.trim() || "Comparison";
    const content = JSON.stringify({ title, columns: args.columns, rows: args.rows });
    const created = await ctx.createArtifact({ type: "comparison", title, content });
    if (!created) {
      return { ok: false, content: "The comparison could not be created." };
    }
    return {
      ok: true,
      content: `Built a comparison of ${args.rows.length} option${args.rows.length === 1 ? "" : "s"} across ${width} columns.`,
      data: { artifactId: created.id, type: "comparison" },
    };
  },
});
