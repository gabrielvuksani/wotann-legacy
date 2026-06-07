import { z } from "zod";
import { defineMethod } from "../method";
import { startTurn } from "../start-turn";

const MAX_IMAGES_PER_TURN = 8;
// About 12 MiB of binary image data as a base64 data URL. This keeps phone uploads useful without
// letting a chat.send request become an unbounded transport/storage blob.
const MAX_IMAGE_URL_CHARS = 16 * 1024 * 1024;

const imageInputSchema = z
  .object({
    imageUrl: z
      .string()
      .min(1)
      .max(MAX_IMAGE_URL_CHARS)
      .refine((value) => value.startsWith("data:image/") || /^https:\/\//i.test(value), {
        message: "imageUrl must be an https URL or data:image URL",
      }),
    detail: z.enum(["low", "high", "original", "auto"]).optional(),
  })
  .strict();

/**
 * Start (or queue) an agent turn. Returns immediately with a `turnId`; the turn runs in the background
 * and its progress + final reply (a `done` event carrying the `TurnResult`) reach the client over the
 * session's event channel. If a turn is already running for the session, the message is QUEUED to run
 * next (chat-like ordering) and the response carries `queued: true`.
 */
export const method = defineMethod({
  name: "chat.send",
  params: z.object({
    sessionId: z.string().min(1).max(128),
    text: z.string().min(1),
    /** The artifact open in the Canvas, when the message is sent from a conversation with one open, so
     * the turn can revise that document in place (the update_artifact tool). Omitted for normal chats. */
    artifactId: z.string().optional(),
    images: z.array(imageInputSchema).max(MAX_IMAGES_PER_TURN).optional(),
  }),
  handle(params, ctx) {
    const { sessionId, text, artifactId, images } = params;
    if (ctx.turns.isActive(sessionId)) {
      const turnId = ctx.turns.enqueue(sessionId, text, artifactId, images);
      ctx.turns.publish(sessionId, "queued", { turnId });
      return { accepted: true, queued: true, turnId, reason: null };
    }
    const turnId = startTurn(ctx, sessionId, text, undefined, artifactId, images);
    return { accepted: true, queued: false, turnId, reason: null };
  },
});
