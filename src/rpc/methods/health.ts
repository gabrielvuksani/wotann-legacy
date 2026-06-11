import { hostname } from "node:os";
import { z } from "zod";
import { defineMethod } from "../method";
import { desktopAvailable } from "../../tools/macos/computer-use";

export const ENGINE_PROTOCOL_VERSION = 104;

/** Liveness probe - no params, always cheap. Carries the host's name so a paired device can show which
 *  machine it is connected to ("Gabriel's MacBook Pro") instead of a generic label, and whether this Mac
 *  can do computer-use, so a client knows to offer the Accessibility grant flow without a separate,
 *  sidecar-spawning cu.permission call. `engineProtocol` and `toolNames` are the stale-daemon guard:
 *  a native app must not silently adopt an older loopback engine that lacks the current source-built
 *  behavior. `computerUse` is the cheap "is the helper installed" check; the actual grant state is
 *  fetched on demand via cu.permission. (#135, #130) */
export const method = defineMethod({
  name: "health",
  params: z.unknown(),
  handle(_params, ctx) {
    const toolNames = ctx.services.registry.list().map((tool) => tool.name).sort();
    return {
      status: "ok",
      name: hostname().replace(/\.local$/i, ""),
      engineProtocol: ENGINE_PROTOCOL_VERSION,
      computerUse: desktopAvailable(),
      rpcMethods: ctx.services.rpcMethodNames ?? [],
      toolNames,
    };
  },
});
