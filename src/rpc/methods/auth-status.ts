import { z } from "zod";
import { defineMethod } from "../method";
import { codexCredentialsInKeyring, defaultCodexAuthPath } from "../../providers/codex-auth";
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
    // A machine-readable phase so the wizard knows whether to wait (pending) or offer retry (failed),
    // rather than guessing from the detail text or waiting out a timeout after a cancelled sign-in.
    const phase = status.ready ? "ready" : auth ? auth.phase() : "idle";
    let detail = status.detail;
    if (!status.ready && auth) {
      if (phase === "pending") detail = "Opening your browser to sign in. Finish there to continue.";
      else if (phase === "failed") detail = auth.error() ?? status.detail;
      else if (codexCredentialsInKeyring(process.env["AGENT_CODEX_AUTH"] ?? defaultCodexAuthPath())) {
        // Signed in via codex, but the credentials live in the OS keyring where Wotann cannot
        // read them - without this note the user just sees "not signed in" with no way out (#57).
        detail =
          "Your ChatGPT sign-in is stored in the system keyring, which Wotann can't read. " +
          'In ~/.codex/config.toml set cli_auth_credentials_store = "file" and run codex login again, ' +
          "or sign in from Wotann here.";
      }
    }
    return { ...status, phase, detail };
  },
});
