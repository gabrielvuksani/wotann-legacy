import type { MemoryRecord, MemoryStore } from "./types";

const PROFILE_HEADER = "What I know about you:";
const RECALL_HEADER = "Possibly relevant right now:";
// Stored memories are ambient context, not talking points; without this line models tend to
// open answers by reciting profile facts ("I know you take your coffee black...") every turn.
const USAGE_NOTE =
  "Use these silently when they help. Do not recite, list, or bring up stored memories unless " +
  "the user asks about them or the task genuinely needs one.";

const DEFAULT_VISIBLE_LIMIT = 8;

// The always-on core is stable identity only (the `profile` kind: name, where you live) - a
// small, capped set that rides every turn. The softer "what I know about you" facts (the
// `preference` kind) are NOT always-on; they surface only when *this* message makes them
// salient, through the same `store.search()` relevance gate `recalled` already uses. Without
// this split a plain "hello" recites "you take your coffee black" every turn.
const CORE_PROFILE_LIMIT = 6;

/** Where a prompt memory came from: the always-on profile block or message-relevant recall. */
export type PromptMemoryOrigin = "profile" | "recall";

export interface PromptMemory extends MemoryRecord {
  readonly origin: PromptMemoryOrigin;
}

export interface PromptMemorySelection {
  /** The minimal always-on core: stable identity (the `profile` kind), capped small. */
  readonly profile: readonly MemoryRecord[];
  /** Memories matched to *this* message - including salient preferences gated in by relevance. */
  readonly recalled: readonly MemoryRecord[];
  readonly profileCount: number;
  readonly relevantCount: number;
  readonly totalCount: number;
  /** The bounded, origin-tagged list shown to the user in the turn receipt. */
  readonly visible: readonly PromptMemory[];
}

const EMPTY_SELECTION: PromptMemorySelection = {
  profile: [],
  recalled: [],
  profileCount: 0,
  relevantCount: 0,
  totalCount: 0,
  visible: [],
};

/**
 * One selection pass shared by the system prompt and the `memory_recalled` receipt, so what
 * the model sees and what the user is told never diverge. The `profile` field is the minimal
 * always-on core (stable identity, the `profile` kind); softer profile facts (preferences) and
 * everything else ride in through `recalled` only when *this* message makes them salient, and
 * those are the ones worth announcing in the live work feed.
 */
export function selectPromptMemories(
  store: MemoryStore | undefined,
  userText: string,
  visibleLimit = DEFAULT_VISIBLE_LIMIT,
  queryWordVectors?: ReadonlyMap<string, Float32Array>,
): PromptMemorySelection {
  if (store === undefined) return EMPTY_SELECTION;
  // The always-on core is stable identity only; preferences are gated by salience below.
  const core = store.profile().filter((record) => record.kind === "profile").slice(0, CORE_PROFILE_LIMIT);
  const coreIds = new Set(core.map((record) => record.id));
  // Excluding only the core (not the whole profile block) is what lets a salient preference -
  // "coffee black" on "what do I usually drink?" - flow back in as a relevance-gated recall hit.
  const recalled = store
    .search(userText, undefined, queryWordVectors !== undefined ? { queryWordVectors } : undefined)
    .filter((record) => !coreIds.has(record.id));
  const visible: PromptMemory[] = [
    ...core.map((record): PromptMemory => ({ ...record, origin: "profile" })),
    ...recalled.map((record): PromptMemory => ({ ...record, origin: "recall" })),
  ].slice(0, visibleLimit);
  return {
    profile: core,
    recalled,
    profileCount: core.length,
    relevantCount: recalled.length,
    totalCount: core.length + recalled.length,
    visible,
  };
}

function bullets(records: readonly MemoryRecord[]): string {
  return records.map((r) => `- ${r.text}`).join("\n");
}

/**
 * Assemble durable memory into one bounded `<memory>` block for the system prompt.
 *
 * Pure by design: it takes the already-selected records and returns text - no I/O,
 * no store, no provider. (wotann's original called fs-backed `renderActiveBlocks()`
 * internally; here the blocks are an *input*, which is what makes this core-clean.)
 *
 * Empty in -> empty out: no fabricated wrapper when there is nothing to say. A
 * recalled record already shown in the profile block is not repeated.
 */
export function buildMemoryContext(
  profile: readonly MemoryRecord[],
  recalled: readonly MemoryRecord[],
): string {
  const profileIds = new Set(profile.map((r) => r.id));
  const freshRecall = recalled.filter((r) => !profileIds.has(r.id));

  const sections: string[] = [];
  if (profile.length > 0) sections.push(`${PROFILE_HEADER}\n${bullets(profile)}`);
  if (freshRecall.length > 0) sections.push(`${RECALL_HEADER}\n${bullets(freshRecall)}`);
  if (sections.length === 0) return "";
  sections.push(USAGE_NOTE);

  return `<memory>\n${sections.join("\n\n")}\n</memory>`;
}
