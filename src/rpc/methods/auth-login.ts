import { z } from "zod";
import { defineMethod } from "../method";
import type { Json } from "../../shared/json";

/**
 * Start signing in with the user's existing ChatGPT plan. Launches the browser OAuth (the codex
 * helper) and returns immediately; the app then polls `auth.status` until it reports ready, so a
 * slow sign-in never holds a connection open. `needsCli` means the sign-in helper isn't installed
 * yet, and the wizard offers `auth.installCli`. No secrets cross the wire.
 */
export const method = defineMethod({
  name: "auth.login",
  params: z.object({ deviceAuth: z.boolean().optional() }),
  handle(params, ctx): Json {
    const auth = ctx.services.auth;
    if (!auth) return { started: false, reason: "Sign-in isn't available on this connection." };
    if (!auth.cliAvailable()) return { started: false, needsCli: true };
    // Fire-and-forget: the browser sign-in can take a while; the app watches auth.status for the result.
    void auth.signIn(params.deviceAuth ? { deviceAuth: true } : {}).catch(() => {});
    return { started: true };
  },
});
