import { hostname } from "node:os";
import { z } from "zod";
import { defineMethod } from "../method";

/** Liveness probe - no params, always cheap. Also carries the host's name so a paired device can show
 *  which machine it is connected to ("Gabriel's MacBook Pro") instead of a generic label. */
export const method = defineMethod({
  name: "health",
  params: z.unknown(),
  handle() {
    return { status: "ok", name: hostname().replace(/\.local$/i, "") };
  },
});
