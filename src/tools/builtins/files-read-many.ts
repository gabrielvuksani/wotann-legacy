import { readFile } from "node:fs/promises";
import { z } from "zod";

import { defineTool } from "../define";
import { confinePath } from "../guards/path-confinement";

const DEFAULT_MAX_BYTES_PER_FILE = 32 * 1024;
const MAX_FILES = 50;

/**
 * Read several text files in ONE call - the batch counterpart to files_read.
 * Prefer this when you need multiple files, so the agent makes one model
 * round-trip instead of one per file. Read-only; each path is confined to the
 * workspace independently, and a single bad path is reported inline rather than
 * failing the whole call (partial success).
 */
export const filesReadMany = defineTool({
  name: "files_read_many",
  description:
    "Read several UTF-8 text files from the workspace in ONE call. Prefer this over many " +
    "separate files_read calls when you need multiple files. Read-only. Returns each file's " +
    "contents under a '===== FILE: <path> =====' header; unreadable paths are flagged inline.",
  risk: "safe",
  // A pure read of workspace state: order-independent with the other files reads, so the
  // driver may overlap a consecutive run of them.
  parallelizable: true,
  schema: z.object({
    paths: z.array(z.string().min(1)).min(1).max(MAX_FILES),
    maxBytesPerFile: z.number().int().positive().max(1_000_000).optional(),
  }),
  async run(args, ctx) {
    const maxBytes = args.maxBytesPerFile ?? DEFAULT_MAX_BYTES_PER_FILE;
    const sections: string[] = [];
    const results: { path: string; ok: boolean; bytes: number; truncated: boolean }[] = [];

    for (const path of args.paths) {
      try {
        const abs = confinePath(ctx.root, path);
        const buf = await readFile(abs);
        const text = buf.subarray(0, maxBytes).toString("utf8");
        const truncated = buf.byteLength > maxBytes;
        const body = truncated ? `${text}\n...[truncated ${buf.byteLength - maxBytes} more bytes]` : text;
        sections.push(`===== FILE: ${path} =====\n${body}`);
        results.push({ path, ok: true, bytes: buf.byteLength, truncated });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        sections.push(`===== FILE: ${path} (ERROR) =====\n${message}`);
        results.push({ path, ok: false, bytes: 0, truncated: false });
      }
    }

    return { ok: true, content: sections.join("\n\n"), data: { results } };
  },
});
