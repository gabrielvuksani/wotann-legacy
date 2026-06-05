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
    return { ...describeAuth(ctx.services.providerInfo ?? null) };
  },
});
