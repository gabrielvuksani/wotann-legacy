import { hostname } from "node:os";
import { z } from "zod";
import { defineMethod } from "../method";
import { desktopAvailable } from "../../tools/macos/computer-use";

/** Liveness probe - no params, always cheap. Carries the host's name so a paired device can show which
 *  machine it is connected to ("Gabriel's MacBook Pro") instead of a generic label, and whether this Mac
 *  can do computer-use, so a client knows to offer the Accessibility grant flow without a separate,
 *  sidecar-spawning cu.permission call. `computerUse` is the cheap "is the helper installed" check; the
 *  actual grant state is fetched on demand via cu.permission. (#135) */
export const method = defineMethod({
  name: "health",
  params: z.unknown(),
  handle(_params, ctx) {
    return {
      status: "ok",
      name: hostname().replace(/\.local$/i, ""),
      computerUse: desktopAvailable(),
      rpcMethods: ctx.services.rpcMethodNames ?? [],
    };
  },
});
