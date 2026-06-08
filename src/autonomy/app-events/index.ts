import type { AppEventProducer } from "../scheduler";
import { createCalendarAppEventProducer } from "./calendar";

export function defaultAppEventProducers(): readonly AppEventProducer[] {
  return [createCalendarAppEventProducer()];
}
