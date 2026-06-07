import { z } from "zod";
import { defineMethod } from "../method";
import { readAutonomyState } from "../../autonomy/store";

/** Return the latest local autonomy journal, if the daemon has one. Read-only. */
export const method = defineMethod({
  name: "journal.latest",
  params: z.object({}).optional(),
  async handle(_params, ctx) {
    const path = ctx.services.autonomyPath;
    if (path === undefined) return { journal: null };
    const state = await readAutonomyState(path);
    return { journal: state.latestJournal };
  },
});
