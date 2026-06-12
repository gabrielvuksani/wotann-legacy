import { z } from "zod";

import type { Json } from "../shared/json";
import { defineTool } from "../tools/define";
import type { RegisteredTool } from "../tools/types";
import { ephemeralInstruction, unsafeToRemember } from "./capture";
import { memoryPrivacyAllowsWrite, memoryPrivacyRequiresReview } from "./privacy";
import type { MemoryKind } from "./types";

/**
 * `remember` - let the model save a durable fact about the user. `safe`: it only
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
	    if (unsafeToRemember(args.text)) {
	      return {
	        ok: false,
	        content: "That looks like a credential, payment number, government ID, or one-time code. I did not save it to memory.",
	        data: { reason: "unsafe_memory_secret" },
	      };
	    }
	    if (ephemeralInstruction(args.text)) {
	      return {
	        ok: false,
	        content: "That reads like a one-off reply instruction or test, not a durable fact about the user. I did not save it.",
	        data: { reason: "ephemeral_memory_instruction" },
	      };
	    }
	    const kind: MemoryKind = args.kind ?? "fact";
	    if (ctx.memoryPrivacy !== undefined && memoryPrivacyRequiresReview(ctx.memoryPrivacy)) {
	      const suggestion = ctx.memory.suggest({ kind, text: args.text, source: ctx.sessionId ?? "agent" });
	      if (suggestion === null) {
	        const data: Json = { duplicate: true };
	        return {
	          ok: true,
	          content: "That memory is already saved.",
	          data,
	        };
	      }
	      const data: Json = { id: suggestion.id, kind: suggestion.kind, review: true };
	      return {
	        ok: true,
	        content: `Queued memory for review: ${suggestion.text}`,
	        data,
	      };
	    }
	    if (ctx.memoryPrivacy !== undefined && !memoryPrivacyAllowsWrite(ctx.memoryPrivacy)) {
	      const data: Json = { reason: "memory_learning_off" };
	      return {
	        ok: false,
	        content: "Memory learning is off. Nothing was saved.",
	        data,
	      };
	    }
	    const record = ctx.memory.remember({ kind, text: args.text, source: ctx.sessionId ?? "agent" });
    return { ok: true, content: `Saved to memory: ${record.text}`, data: { id: record.id, kind: record.kind } };
  },
});

/**
 * `recall` - let the model search its durable memory on demand (the always-loaded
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
 * `forget` - remove something the agent remembered, when the user asks. `safe`: it
 * is the user exercising control over their own memory. It removes only the *single
 * closest* matching memory and reports exactly what went (transparency). Precision
 * over recall on purpose: deleting one memory the user didn't mean is a trust
 * violation, so a broad description never sprays-deletes loosely-related memories.
 * To remove several, the agent asks again per item.
 */
export const forgetTool = defineTool({
  name: "forget",
  description:
    "Forget one thing you remembered about the user, when they ask you to. Describe the single memory to " +
    "remove as specifically as you can; only the closest match is deleted (never loosely-related ones). " +
    "Always tell the user exactly what you forgot. To remove several things, call this once per thing.",
  risk: "safe",
  schema: z.object({ about: z.string().min(1) }),
  async run(args, ctx) {
    const memory = ctx.memory;
    if (memory === undefined) return { ok: false, content: "Memory is not available right now." };
    const target = memory.search(args.about, 1)[0]; // the single best match - never over-delete
    if (target === undefined) return { ok: true, content: `Nothing in memory matched "${args.about}".` };
    memory.forget(target.id);
    return { ok: true, content: `Forgot: ${target.text}`, data: { id: target.id } };
  },
});

/** The memory toolset, added to the registry when memory is wired. */
export function memoryTools(): readonly RegisteredTool[] {
  return [rememberTool, recallTool, forgetTool];
}
