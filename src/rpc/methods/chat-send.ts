import { z } from "zod";
import { defineMethod } from "../method";
import { startTurn } from "../start-turn";

const MAX_IMAGES_PER_TURN = 8;
// About 12 MiB of binary image data as a base64 data URL. This keeps phone uploads useful without
// letting a chat.send request become an unbounded transport/storage blob.
const MAX_IMAGE_URL_CHARS = 16 * 1024 * 1024;
const MAX_TEXT_ATTACHMENTS_PER_TURN = 6;
const MAX_TEXT_ATTACHMENT_CHARS = 40_000;
const MAX_TOTAL_TEXT_ATTACHMENT_CHARS = 120_000;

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

const textAttachmentSchema = z
  .object({
    name: z.string().min(1).max(180),
    mimeType: z.string().min(1).max(120).optional(),
    text: z.string().min(1).max(MAX_TEXT_ATTACHMENT_CHARS),
  })
  .strict();

const clientSchema = z
  .object({
    surface: z.enum(["macos", "ios", "cli", "web", "other"]),
    deviceName: z.string().trim().min(1).max(80).optional(),
  })
  .strict();

const paramsSchema = z
  .object({
    sessionId: z.string().min(1).max(128),
    text: z.string().min(1),
    /** The artifact open in the Canvas, when the message is sent from a conversation with one open, so
     * the turn can revise that document in place (the update_artifact tool). Omitted for normal chats. */
    artifactId: z.string().optional(),
    images: z.array(imageInputSchema).max(MAX_IMAGES_PER_TURN).optional(),
    attachments: z.array(textAttachmentSchema).max(MAX_TEXT_ATTACHMENTS_PER_TURN).optional(),
    client: clientSchema.optional(),
  })
  .superRefine((params, ctx) => {
    const total = (params.attachments ?? []).reduce((sum, attachment) => sum + attachment.text.length, 0);
    if (total > MAX_TOTAL_TEXT_ATTACHMENT_CHARS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["attachments"],
        message: "attached file text is too large",
      });
    }
  });

/**
 * Start (or queue) an agent turn. Returns immediately with a `turnId`; the turn runs in the background
 * and its progress + final reply (a `done` event carrying the `TurnResult`) reach the client over the
 * session's event channel. If a turn is already running for the session, the message is QUEUED to run
 * next (chat-like ordering) and the response carries `queued: true`.
 */
export const method = defineMethod({
  name: "chat.send",
  params: paramsSchema,
  handle(params, ctx) {
    const { sessionId, text, artifactId, images, attachments, client } = params;
    if (ctx.turns.isActive(sessionId)) {
      const turnId = ctx.turns.enqueue(sessionId, text, artifactId, images, attachments, client);
      ctx.turns.publish(sessionId, "queued", { turnId });
      return { accepted: true, queued: true, turnId, reason: null };
    }
    const turnId = startTurn(ctx, sessionId, text, undefined, artifactId, images, attachments, client);
    return { accepted: true, queued: false, turnId, reason: null };
  },
});
