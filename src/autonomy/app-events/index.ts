import type { AppEventProducer } from "../scheduler";
import { createCalendarAppEventProducer } from "./calendar";
import { createRemindersAppEventProducer } from "./reminders";

export function defaultAppEventProducers(): readonly AppEventProducer[] {
  return [createCalendarAppEventProducer(), createRemindersAppEventProducer()];
}
