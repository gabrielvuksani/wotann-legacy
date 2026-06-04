import type { MemoryRecord } from "./types";

const PROFILE_HEADER = "What I know about you:";
const RECALL_HEADER = "Possibly relevant right now:";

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

  return `<memory>\n${sections.join("\n\n")}\n</memory>`;
}
