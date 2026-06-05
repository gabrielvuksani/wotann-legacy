import { z } from "zod";
import { defineTool } from "../define";

/**
 * Rewrite the document the user currently has open in the Canvas. The driver offers this tool ONLY
 * when a document is open this turn (it injects the current content into the prompt and binds
 * `ctx.updateArtifact` to that document); otherwise the model never sees it. The agent provides the
 * COMPLETE new document, not a diff. Safe by design: the change is in-app, fully reversible (the prior
 * content is kept as a version), and the user is watching it update live - so it stays fluid ("make it
 * warmer" just works) instead of gating every revision behind a consent click.
 */
export const updateArtifact = defineTool({
  name: "update_artifact",
  description:
    "Rewrite the document the user currently has open in the Canvas, replacing it with the complete " +
    "new content you provide. Use this when they ask you to revise, rewrite, shorten, lengthen, " +
    "change the tone of, or otherwise edit the open document. Provide the FULL new document text, not " +
    "a diff or a fragment. The previous version is kept automatically, so edits are never lost.",
  risk: "safe",
  schema: z.object({
    content: z.string().min(1).describe("The complete new document content (the whole document, not a diff)."),
  }),
  async run(args, ctx) {
    if (!ctx.updateArtifact) {
      return { ok: false, content: "There is no open document to update right now." };
    }
    const saved = await ctx.updateArtifact(args.content);
    if (!saved) return { ok: false, content: "The open document could not be updated." };
    const plural = saved.versionCount === 1 ? "" : "s";
    return {
      ok: true,
      content: `Updated the open document "${saved.title}". The previous version was kept (${saved.versionCount} earlier version${plural} saved).`,
      data: { artifactId: saved.id, versionCount: saved.versionCount },
    };
  },
});
