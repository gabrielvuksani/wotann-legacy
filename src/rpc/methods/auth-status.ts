import { z } from "zod";
import { defineMethod } from "../method";
import { describeAuth } from "../../providers/status";

/**
 * Whether the daemon is signed in and ready to run a turn, and a friendly summary of which provider
 * and model are active. The app uses `ready` to choose between starting a conversation and showing
 * the onboarding sign-in step. Read-only; no secrets. No params.
 */
export const method = defineMethod({
  name: "auth.status",
  params: z.object({}),
  handle(_params, ctx) {
    const status = describeAuth(ctx.services.providerInfo ?? null);
    const auth = ctx.services.auth;
    // While a sign-in is mid-flight (or just failed), say so honestly, so the wizard can wait or retry
    // instead of looking stuck. Once the provider is adopted, `ready` flips true through the getter.
    if (!status.ready && auth) {
      const phase = auth.phase();
      if (phase === "pending") {
        return { ...status, detail: "Opening your browser to sign in. Finish there to continue." };
      }
      if (phase === "failed") {
        return { ...status, detail: auth.error() ?? status.detail };
      }
    }
    return { ...status };
  },
});
