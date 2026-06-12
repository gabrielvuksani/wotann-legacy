import { z } from "zod";
import { defineMethod } from "../method";
import { desktopAvailable, runCu } from "../../tools/macos/computer-use";
import type { Json } from "../../shared/json";

function unavailable(reason: string, message: string): Json {
  return { available: false, reason, message };
}

// The paired phone asking "what does my Mac look like right now?" - the user looking at their
// own screen from their pocket, not an agent action. The capture is transient: streamed back to
// the device that asked and never written to a session log or disk. Honest failures carry a
// reason the phone can explain (helper missing, Screen Recording not granted, capture failed).
export const method = defineMethod({
  name: "desktop.peek",
  params: z.object({ app: z.string().max(120).optional() }),
  async handle(params): Promise<Json> {
    if (!desktopAvailable()) {
      return unavailable("no_helper", "This Mac's screen helper is not installed, so there is nothing to capture.");
    }
    const result = await runCu({ cmd: "screenshot", ...(params.app !== undefined ? { app: params.app } : {}) });
    if (!result.ok || result.imageUrl === undefined || result.width === undefined || result.height === undefined) {
      return unavailable(
        "capture_failed",
        result.error !== undefined && result.error.length > 0
          ? result.error
          : "The Mac could not capture its screen. Screen Recording permission may be off in System Settings.",
      );
    }
    const image: Json = {
      imageUrl: result.imageUrl,
      width: result.width,
      height: result.height,
      ...(result.app !== undefined ? { app: result.app } : {}),
      capturedAt: new Date().toISOString(),
    };
    return { available: true, image };
  },
});
