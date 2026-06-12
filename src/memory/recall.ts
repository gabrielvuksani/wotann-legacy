import type { MemoryRecord, MemoryStore } from "./types";

const PROFILE_HEADER = "What I know about you:";
const RECALL_HEADER = "Possibly relevant right now:";
// Stored memories are ambient context, not talking points; without this line models tend to
// open answers by reciting profile facts ("I know you take your coffee black...") every turn.
const USAGE_NOTE =
  "Use these silently when they help. Do not recite, list, or bring up stored memories unless " +
  "the user asks about them or the task genuinely needs one.";

const DEFAULT_VISIBLE_LIMIT = 8;

/** Where a prompt memory came from: the always-on profile block or message-relevant recall. */
export type PromptMemoryOrigin = "profile" | "recall";

export interface PromptMemory extends MemoryRecord {
  readonly origin: PromptMemoryOrigin;
}

export interface PromptMemorySelection {
  readonly profile: readonly MemoryRecord[];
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
 * the model sees and what the user is told never diverge. Profile entries are ambient
 * ("always loaded"); recalled entries matched *this* message and are the ones worth
 * announcing in the live work feed.
 */
export function selectPromptMemories(
  store: MemoryStore | undefined,
  userText: string,
  visibleLimit = DEFAULT_VISIBLE_LIMIT,
  queryWordVectors?: ReadonlyMap<string, Float32Array>,
): PromptMemorySelection {
  if (store === undefined) return EMPTY_SELECTION;
  const profile = store.profile();
  const profileIds = new Set(profile.map((record) => record.id));
  const recalled = store
    .search(userText, undefined, queryWordVectors !== undefined ? { queryWordVectors } : undefined)
    .filter((record) => !profileIds.has(record.id));
  const visible: PromptMemory[] = [
    ...profile.map((record): PromptMemory => ({ ...record, origin: "profile" })),
    ...recalled.map((record): PromptMemory => ({ ...record, origin: "recall" })),
  ].slice(0, visibleLimit);
  return {
    profile,
    recalled,
    profileCount: profile.length,
    relevantCount: recalled.length,
    totalCount: profile.length + recalled.length,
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
