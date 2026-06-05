import { describe, expect, test } from "bun:test";
import { parseLocalDateTime } from "./datetime";

describe("parseLocalDateTime", () => {
  test("parses a full ISO-style local datetime", () => {
    const r = parseLocalDateTime("2026-06-05T14:30");
    expect(r).toEqual({ ok: true, value: { year: 2026, month: 6, day: 5, hour: 14, minute: 30 } });
  });

  test("accepts a space separator and trailing seconds", () => {
    const r = parseLocalDateTime("2026-12-31 09:05:00");
    expect(r).toEqual({ ok: true, value: { year: 2026, month: 12, day: 31, hour: 9, minute: 5 } });
  });

  test("a date with no time defaults to 09:00 (a sensible morning reminder)", () => {
    const r = parseLocalDateTime("2026-06-05");
    expect(r).toEqual({ ok: true, value: { year: 2026, month: 6, day: 5, hour: 9, minute: 0 } });
  });

  test("trims surrounding whitespace", () => {
    const r = parseLocalDateTime("  2026-06-05T08:00  ");
    expect(r).toEqual({ ok: true, value: { year: 2026, month: 6, day: 5, hour: 8, minute: 0 } });
  });

  test("rejects a relative phrase with a clear instruction to pass an explicit date", () => {
    const r = parseLocalDateTime("tomorrow at 5pm");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.toLowerCase()).toContain("yyyy-mm-dd");
  });

  test("rejects an impossible month", () => {
    const r = parseLocalDateTime("2026-13-01T10:00");
    expect(r.ok).toBe(false);
  });

  test("rejects an impossible day", () => {
    const r = parseLocalDateTime("2026-06-31T10:00");
    expect(r.ok).toBe(false);
  });

  test("rejects an out-of-range hour", () => {
    const r = parseLocalDateTime("2026-06-05T24:00");
    expect(r.ok).toBe(false);
  });

  test("rejects an out-of-range minute", () => {
    const r = parseLocalDateTime("2026-06-05T10:60");
    expect(r.ok).toBe(false);
  });

  test("rejects an empty string", () => {
    expect(parseLocalDateTime("").ok).toBe(false);
  });

  test("toArgvParts renders the five components as strings in y,m,d,h,min order", () => {
    const r = parseLocalDateTime("2026-06-05T14:30");
    expect(r.ok).toBe(true);
    if (r.ok) {
      const { toArgvParts } = require("./datetime");
      expect(toArgvParts(r.value)).toEqual(["2026", "6", "5", "14", "30"]);
    }
  });
});
