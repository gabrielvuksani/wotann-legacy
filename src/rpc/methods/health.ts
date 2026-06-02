import { z } from "zod";
import { defineMethod } from "../method";

/** Liveness probe — no params, always cheap. */
export const method = defineMethod({
  name: "health",
  params: z.unknown(),
  handle() {
    return { status: "ok" };
  },
});
