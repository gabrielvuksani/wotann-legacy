import { z } from "zod";

import { defineTool } from "../tools/define";
import type { RegisteredTool } from "../tools/types";
import type { MemoryKind } from "./types";

/**
 * `remember` — let the model save a durable fact about the user. `safe`: it only
 * writes to the user's own local memory, so it needs no confirmation. The model is
 * told to use it for stable, worth-keeping things and to phrase them about the user.
 */
export const rememberTool = defineTool({
  name: "remember",
  description:
    "Save a durable fact about the user or their world so you can recall it in future conversations. " +
    "Use it for stable, worth-keeping things: their name, preferences, important dates, ongoing projects. " +
    "Phrase it as a short statement about the user, e.g. \"Your dentist appointment is June 5\". " +
    "kind: 'profile' or 'preference' for always-remembered facts about who they are; 'fact' or 'episode' otherwise.",
  risk: "safe",
  schema: z.object({
    text: z.string().min(1).max(2000),
    kind: z.enum(["profile", "preference", "fact", "episode"]).optional(),
  }),
  async run(args, ctx) {
    if (ctx.memory === undefined) return { ok: false, content: "Memory is not available right now." };
    const kind: MemoryKind = args.kind ?? "fact";
    const record = ctx.memory.remember({ kind, text: args.text, source: ctx.sessionId ?? "agent" });
    return { ok: true, content: `Saved to memory: ${record.text}`, data: { id: record.id, kind: record.kind } };
  },
});

/**
 * `recall` — let the model search its durable memory on demand (the always-loaded
 * profile is injected automatically, but this digs for specifics). Also `safe`.
 */
export const recallTool = defineTool({
  name: "recall",
  description:
    "Search your durable memory for what you already know about the user. " +
    "Use it when the user refers to something from a past conversation, or before saying you do not know.",
  risk: "safe",
  schema: z.object({
    query: z.string().min(1),
    limit: z.number().int().positive().max(20).optional(),
  }),
  async run(args, ctx) {
    if (ctx.memory === undefined) return { ok: false, content: "Memory is not available right now." };
    const hits = ctx.memory.search(args.query, args.limit);
    if (hits.length === 0) return { ok: true, content: "No matching memories." };
    return {
      ok: true,
      content: hits.map((h) => `- ${h.text}`).join("\n"),
      data: { count: hits.length },
    };
  },
});

/**
 * `forget` — remove something the agent remembered, when the user asks. `safe`: it
 * is the user exercising control over their own memory. It searches by description,
 * removes the matches, and reports exactly what was forgotten (transparency).
 */
export const forgetTool = defineTool({
  name: "forget",
  description:
    "Forget something you remembered about the user, when they ask you to. Give a short description of what to " +
    "forget; the closest matching memories are removed. Always tell the user exactly what you forgot.",
  risk: "safe",
  schema: z.object({
    about: z.string().min(1),
    limit: z.number().int().positive().max(10).optional(),
  }),
  async run(args, ctx) {
    const memory = ctx.memory;
    if (memory === undefined) return { ok: false, content: "Memory is not available right now." };
    const matches = memory.search(args.about, args.limit ?? 3);
    if (matches.length === 0) return { ok: true, content: `Nothing in memory matched "${args.about}".` };
    const forgotten = matches.filter((m) => memory.forget(m.id));
    return {
      ok: true,
      content: "Forgot:\n" + forgotten.map((m) => `- ${m.text}`).join("\n"),
      data: { count: forgotten.length },
    };
  },
});

/** The memory toolset, added to the registry when memory is wired. */
export function memoryTools(): readonly RegisteredTool[] {
  return [rememberTool, recallTool, forgetTool];
}
