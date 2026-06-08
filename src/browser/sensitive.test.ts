import { describe, expect, test } from "bun:test";

import { browserEntryNeedsSensitiveAck, browserTextPreview, shouldRedactBrowserEntry } from "./sensitive";

describe("browser/sensitive", () => {
  test("requires explicit acknowledgement for secret-like browser fields", () => {
    expect(browserEntryNeedsSensitiveAck({ role: "textbox", name: "Password", text: "secret" })).toBe(true);
    expect(browserEntryNeedsSensitiveAck({ role: "textbox", name: "Credit card number", text: "4111111111111111" })).toBe(true);
    expect(browserEntryNeedsSensitiveAck({ role: "textbox", name: "Search", text: "wotann" })).toBe(false);
    expect(browserEntryNeedsSensitiveAck({ role: "textbox", name: "Password", text: "secret", sensitive: true })).toBe(false);
  });

  test("redacts sensitive previews even when the acknowledgement flag is missing", () => {
    expect(shouldRedactBrowserEntry({ role: "textbox", name: "Password", text: "secret" })).toBe(true);
    expect(browserTextPreview({ role: "textbox", name: "Password", text: "secret" })).toBe("[sensitive text hidden]");
    expect(browserTextPreview({ role: "textbox", name: "Search", text: "wotann" })).toBe("wotann");
  });
});
