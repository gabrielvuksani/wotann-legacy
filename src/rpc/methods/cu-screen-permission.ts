import { z } from "zod";
import { defineMethod } from "../method";
import { requestScreenPermission } from "../../tools/macos/computer-use";

/**
 * Ask macOS for (or just check) the Screen Recording grant the visual computer-use fallback needs.
 * `prompt` true shows the system permission flow; false only preflights for onboarding/status UI.
 */
export const method = defineMethod({
  name: "cu.screenPermission",
  params: z.object({ prompt: z.boolean().optional() }),
  async handle(params) {
    return await requestScreenPermission(params.prompt ?? false);
  },
});
