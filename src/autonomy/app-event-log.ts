import type { ObservedAppEvent } from "./scheduler";
import type { AppEventRecord, AutonomyState } from "./store";

const MAX_APP_EVENT_RECORDS = 50;

function appEventKey(event: ObservedAppEvent): string {
  return event.id?.trim() || event.event.trim();
}

function recordKey(record: AppEventRecord): string {
  return record.id.trim() || record.event.trim();
}

/** Keep a bounded, reviewable list of app events the scheduler has actually observed. */
export function recordObservedAppEvents(
  state: AutonomyState,
  observed: readonly ObservedAppEvent[],
  observedAt: string,
): AutonomyState {
  if (observed.length === 0) return state;
  const byKey = new Map<string, AppEventRecord>();
  for (const record of state.appEvents) byKey.set(recordKey(record), record);
  for (const event of observed) {
    const cleanEvent = event.event.trim();
    const key = appEventKey(event);
    if (cleanEvent.length === 0 || key.length === 0) continue;
    const current = byKey.get(key);
    byKey.set(key, {
      id: key,
      event: cleanEvent,
      observedAt,
      seenCount: (current?.seenCount ?? 0) + 1,
    });
  }
  return {
    ...state,
    appEvents: [...byKey.values()]
      .sort((a, b) => b.observedAt.localeCompare(a.observedAt))
      .slice(0, MAX_APP_EVENT_RECORDS),
  };
}

export function knownAppEventKeys(state: AutonomyState): Set<string> {
  return new Set(state.appEvents.map(recordKey));
}
