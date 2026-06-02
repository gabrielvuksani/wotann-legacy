import { z } from "zod";
import type { Json } from "../shared/json";

/** Recursive zod schema for an arbitrary JSON value. */
export const jsonSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonSchema),
    z.record(jsonSchema),
  ]),
);

/**
 * One immutable record in a session's append-only log. `seq` is 1-based and
 * monotonic within a session; `at` is an ISO-8601 timestamp; `kind` tags the
 * record (e.g. "user_message", "tool_call", "tool_result"); `data` is the
 * structured payload.
 */
export const sessionEventSchema = z
  .object({
    seq: z.number().int().positive(),
    at: z.string().min(1),
    kind: z.string().min(1),
    data: jsonSchema,
  })
  .strict();

export type SessionEvent = Readonly<z.infer<typeof sessionEventSchema>>;

/** What a caller supplies to append an event; `seq` is assigned by the store. */
export interface SessionEventInput {
  readonly kind: string;
  readonly data: Json;
  /** Optional override for the timestamp (tests pass a fixed value). */
  readonly at?: string;
}
