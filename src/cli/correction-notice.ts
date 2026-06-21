/**
 * The honest final answer to print after a turn whose draft was streamed live, when the verifier caught a
 * contradiction and the answer was rewritten. The CLI streams the model's draft to stdout as it arrives,
 * so a contradicted turn leaves an overclaim ("Done ...") on screen that a terminal cannot un-print; this
 * returns the honest rewrite so the session ENDS on the corrected answer, never a false success.
 *
 * Returns null for every ordinary turn - a non-contradicted verdict, a stopped turn, an empty reply, or a
 * reply that equals what was streamed - so a normal turn prints exactly as it did before. Gating on the
 * `contradicted` verdict (not a raw text diff) means intermediate narration a normal turn may have
 * streamed before its answer never trips a spurious correction notice.
 */
export function correctionNotice(
  streamedText: string,
  result: { readonly reply: string; readonly stopped?: boolean; readonly verdict?: { readonly verdict: string } },
): string | null {
  if (result.stopped === true) return null;
  if (result.verdict?.verdict !== "contradicted") return null;
  if (result.reply.length === 0 || result.reply === streamedText) return null;
  return result.reply;
}
