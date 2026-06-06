import { z } from "zod";
import { defineMethod } from "../method";
import { requestDesktopPermission } from "../../tools/macos/computer-use";

/**
 * Ask macOS for (or just check) the Accessibility grant the desktop computer-use verbs need, so the app
 * can prompt the user instead of making them find the setting. `prompt` true shows the system grant
 * dialog when not yet trusted; false just checks (for polling until the user has allowed it). Runs the
 * sidecar through the same path the real computer-use uses, so the grant attaches to the right identity.
 */
export const method = defineMethod({
  name: "cu.permission",
  params: z.object({ prompt: z.boolean().optional() }),
  async handle(params) {
    return await requestDesktopPermission(params.prompt ?? false);
  },
});
