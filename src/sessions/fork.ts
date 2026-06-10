import { randomUUID } from "node:crypto";

import { ACCESS_SET, accessOfSession } from "../access/level";
import { MODEL_SET, modelOfSession } from "../providers/selection";
import { PROJECT_ASSIGNED, projectOfSession } from "../projects/assignment";
import type { Json } from "../shared/json";
import { appendEvent, readEvents } from "./store";
import type { SessionEvent } from "./types";

export const SESSION_FORKED = "session_forked";

export function newForkSessionId(): string {
  return `fork-${randomUUID()}`;
}

async function copyEvents(dir: string, targetId: string, events: readonly SessionEvent[]): Promise<void> {
  for (const event of events) {
    await appendEvent(dir, targetId, { kind: event.kind, data: event.data, at: event.at });
  }
}

async function appendCurrentSettings(
  dir: string,
  targetId: string,
  sourceEvents: readonly SessionEvent[],
  copiedEvents: readonly SessionEvent[],
): Promise<void> {
  const projectId = projectOfSession(sourceEvents);
  if (projectId !== projectOfSession(copiedEvents)) await appendEvent(dir, targetId, { kind: PROJECT_ASSIGNED, data: { projectId } });

  const access = accessOfSession(sourceEvents);
  if (access !== accessOfSession(copiedEvents)) await appendEvent(dir, targetId, { kind: ACCESS_SET, data: { level: access } });

  const model = modelOfSession(sourceEvents);
  const copiedModel = modelOfSession(copiedEvents);
  if (
    model !== null &&
    (copiedModel === null ||
      copiedModel.model !== model.model ||
      copiedModel.effort !== model.effort ||
      copiedModel.provider !== model.provider)
  ) {
    const data: Record<string, Json> = {
      model: model.model,
      ...(model.effort ? { effort: model.effort } : {}),
      ...(model.provider !== undefined ? { provider: model.provider } : {}),
    };
    await appendEvent(dir, targetId, { kind: MODEL_SET, data });
  }
}

/**
 * Copy a session branch into a new log. `upToSeq` is inclusive; absent means the whole conversation.
 * A meta event is appended last so the fork sorts as recently touched while replay ignores it.
 */
export async function forkSession(
  dir: string,
  sourceSessionId: string,
  opts?: { readonly upToSeq?: number; readonly newSessionId?: string },
): Promise<{ readonly sessionId: string; readonly copied: number }> {
  const source = await readEvents(dir, sourceSessionId);
  if (source.length === 0) throw new Error(`unknown or empty session: ${sourceSessionId}`);
  const targetId = opts?.newSessionId ?? newForkSessionId();
  const copied = opts?.upToSeq === undefined ? source : source.filter((e) => e.seq <= opts.upToSeq!);
  if (copied.length === 0) throw new Error(`no source events at or before seq ${opts?.upToSeq}`);
  await copyEvents(dir, targetId, copied);
  await appendEvent(dir, targetId, {
    kind: SESSION_FORKED,
    data: { sourceSessionId, upToSeq: copied[copied.length - 1]!.seq, mode: "copy" },
  });
  return { sessionId: targetId, copied: copied.length };
}

/**
 * Create an edited branch by copying everything before the selected user message. Current settings
 * are carried over from the source log before the edited turn runs.
 */
export async function forkBeforeUserMessage(
  dir: string,
  sourceSessionId: string,
  userSeq: number,
  newSessionId?: string,
): Promise<{ readonly sessionId: string; readonly sourceText: string; readonly copied: number }> {
  const source = await readEvents(dir, sourceSessionId);
  const selected = source.find((e) => e.seq === userSeq);
  if (selected === undefined) throw new Error(`no event ${userSeq} in ${sourceSessionId}`);
  if (selected.kind !== "user_message") throw new Error(`event ${userSeq} is not a user message`);
  const sourceText = readText(selected.data);
  if (sourceText === null) throw new Error(`event ${userSeq} has no text`);
  const targetId = newSessionId ?? newForkSessionId();
  const prefix = source.filter((e) => e.seq < userSeq);
  await copyEvents(dir, targetId, prefix);
  await appendCurrentSettings(dir, targetId, source, prefix);
  await appendEvent(dir, targetId, {
    kind: SESSION_FORKED,
    data: { sourceSessionId, editedFromSeq: userSeq, mode: "edit" },
  });
  return { sessionId: targetId, sourceText, copied: prefix.length };
}

function readText(data: Json): string | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const text = (data as { text?: unknown }).text;
  return typeof text === "string" ? text : null;
}
