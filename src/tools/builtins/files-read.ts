import { readFile } from "node:fs/promises";
import { z } from "zod";

import { defineTool } from "../define";
import { confinePath } from "../guards/path-confinement";

const DEFAULT_MAX_BYTES = 64 * 1024;

/**
 * The "read" half of the v0 verb: read a UTF-8 text file from the workspace by
 * relative path. Read-only; output is byte-capped and confined to the workspace.
 */
export const filesRead = defineTool({
  name: "files_read",
  description: "Read a UTF-8 text file from the workspace by relative path. Read-only.",
  risk: "safe",
  // A pure read of workspace state: order-independent with the other files reads, so the
  // driver may overlap a consecutive run of them.
  parallelizable: true,
  schema: z.object({
    path: z.string().min(1),
    maxBytes: z.number().int().positive().max(1_000_000).optional(),
  }),
  async run(args, ctx) {
    const abs = confinePath(ctx.root, args.path);
    const maxBytes = args.maxBytes ?? DEFAULT_MAX_BYTES;
    const buf = await readFile(abs);
    const text = buf.subarray(0, maxBytes).toString("utf8");
    const truncated = buf.byteLength > maxBytes;
    const content = truncated
      ? `${text}\n...[truncated ${buf.byteLength - maxBytes} more bytes]`
      : text;
    return {
      ok: true,
      content,
      data: { path: args.path, bytes: buf.byteLength, truncated },
    };
  },
});
