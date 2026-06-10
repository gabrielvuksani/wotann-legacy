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
    // Distinguish "this daemon cannot sign in at all" from "the install itself failed".
    if (!auth) return { ok: false, reason: "Sign-in isn't available on this daemon." };
    const ok = await auth.installCli();
    const reason = ok ? undefined : (auth.error() ?? "The install didn't finish. Try again.");
    return { ok, ...(reason !== undefined ? { reason } : {}) };
  },
});
