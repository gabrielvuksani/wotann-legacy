import { randomUUID } from "node:crypto";

import type { Message } from "../core/types";
import { recentActivity } from "../sessions/feed";
import { listSessionSummaries } from "../sessions/summary";
import { appendEvent } from "../sessions/store";
import type { RuntimeServices } from "../runtime/services";
import { memoryPrivacyAllowsWrite } from "../memory/privacy";
import { mutateAutonomyState } from "./store";
import type { JournalRecord } from "./store";

export interface NightlyJournalInput {
  readonly services: RuntimeServices;
  readonly statePath: string;
  readonly now: Date;
  readonly nightBudget: number;
}

function oneLine(text: string, max = 260): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > max ? `${collapsed.slice(0, max)}...` : collapsed;
}

function dayStamp(now: Date): string {
  return now.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function journalTitle(now: Date): string {
  return `Morning Briefing - ${dayStamp(now)}`;
}

async function memoryWritesAllowed(services: RuntimeServices): Promise<boolean> {
  const privacy = services.memoryPrivacy ? await services.memoryPrivacy() : undefined;
  return privacy === undefined || memoryPrivacyAllowsWrite(privacy);
}

async function journalMessages(services: RuntimeServices, now: Date, limit: number): Promise<readonly Message[]> {
  const [activity, sessions] = await Promise.all([
    recentActivity(services.sessionsDir, limit),
    listSessionSummaries(services.sessionsDir),
  ]);
  const activityLines = activity.length === 0
    ? "No notable activity was recorded."
    : activity.map((entry) => `- ${entry.text} (${entry.title || entry.sessionId}, ${entry.at})`).join("\n");
  const sessionLines = sessions.slice(0, Math.max(6, Math.min(limit, 24))).map(
    (session) => `- ${session.title}: ${session.preview || "no reply yet"} (${session.lastActivity})`,
  ).join("\n") || "No recent conversations.";
  const prompt =
    `Today is ${dayStamp(now)}. Write the user's nightly journal as a concise morning briefing.\n\n` +
    `Use only the activity and sessions below. Do not invent facts. Do not claim you acted overnight.\n` +
    `Include: what happened, what may need attention, and one short memory-worthy episode.\n\n` +
    `Recent activity:\n${activityLines}\n\nRecent conversations:\n${sessionLines}`;
  return [
    {
      role: "system",
      content:
        "You write private, local morning briefings for a personal computer-use agent. " +
        "Be concise, factual, and useful. You have no tools in this mode.",
    },
    { role: "user", content: prompt },
  ];
}

export async function runNightlyJournal(input: NightlyJournalInput): Promise<JournalRecord> {
  const sessionId = `autonomy-${input.now.toISOString().slice(0, 10)}-${randomUUID()}`;
  await appendEvent(input.services.sessionsDir, sessionId, {
    kind: "autonomy_run",
    data: { type: "nightly_journal", mode: "prepare_only" },
  });
  const response = await input.services.provider.complete({
    messages: await journalMessages(input.services, input.now, input.nightBudget),
    tools: [],
  });
  const content = response.content.trim() || "No notable activity was recorded.";
  await appendEvent(input.services.sessionsDir, sessionId, {
    kind: "model_response",
    data: { content, toolCalls: [] },
  });
  await appendEvent(input.services.sessionsDir, sessionId, { kind: "assistant_message", data: { text: content } });

  let memoryId: string | null = null;
  if (input.services.memory !== undefined && await memoryWritesAllowed(input.services)) {
    const memory = input.services.memory.remember({
      kind: "episode",
      text: `Morning briefing for ${dayStamp(input.now)}: ${oneLine(content)}`,
      source: sessionId,
      createdAt: input.now.toISOString(),
    });
    memoryId = memory.id;
    await appendEvent(input.services.sessionsDir, sessionId, {
      kind: "memory_captured",
      data: { id: memory.id, kind: memory.kind, text: memory.text },
    });
  }

  let artifactId: string | null = null;
  if (input.services.createArtifact !== undefined) {
    const artifact = await input.services.createArtifact({
      type: "morning_briefing",
      title: journalTitle(input.now),
      content,
      sessionId,
      projectId: null,
    });
    artifactId = artifact?.id ?? null;
  }

  const record: JournalRecord = {
    id: randomUUID(),
    sessionId,
    title: journalTitle(input.now),
    summary: oneLine(content, 500),
    memoryId,
    artifactId,
    ranAt: input.now.toISOString(),
  };
  // Through the lock: a goal run or app-event write landing mid-journal must not be clobbered.
  await mutateAutonomyState(input.statePath, (previous) => ({
    ...previous,
    lastJournalRunAt: input.now.toISOString(),
    latestJournal: record,
  }));
  return record;
}
