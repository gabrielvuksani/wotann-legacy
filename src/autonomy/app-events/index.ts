import type { AppEventProducer } from "../scheduler";
import { createCalendarAppEventProducer } from "./calendar";
import { createMailAppEventProducer } from "./mail";
import { createMusicAppEventProducer } from "./music";
import { createNotesAppEventProducer } from "./notes";
import { createRemindersAppEventProducer } from "./reminders";

export function defaultAppEventProducers(): readonly AppEventProducer[] {
  return [
    createCalendarAppEventProducer(),
    createRemindersAppEventProducer(),
    createMailAppEventProducer(),
    createNotesAppEventProducer(),
    createMusicAppEventProducer(),
  ];
}
