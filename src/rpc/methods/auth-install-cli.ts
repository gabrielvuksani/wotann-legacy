import { z } from "zod";
import { defineMethod } from "../method";

/**
 * Install the sign-in helper (the codex CLI) so a user with no terminal can finish setup from the
 * app. The wizard calls this only after the user taps Install - that tap is the consent. Returns
 * whether it succeeded; on failure the wizard shows manual guidance.
 */
export const method = defineMethod({
  name: "auth.installCli",
  params: z.object({}),
  async handle(_params, ctx) {
    const auth = ctx.services.auth;
    if (!auth) return { ok: false };
    const ok = await auth.installCli();
    return { ok };
  },
});
