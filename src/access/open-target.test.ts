import { describe, expect, test } from "bun:test";

import { targetIsWebUrl, openItemTarget } from "./open-target";
import type { ToolCall } from "../core/types";

describe("access/open-target", () => {
  describe("targetIsWebUrl", () => {
    test("web and app URL schemes are URLs (they leave the contained browser)", () => {
      for (const url of [
        "http://example.com",
        "https://example.com/path?q=1",
        "mailto:a@b.c",
        "tel:+15551234",
        "ftp://host/file",
        "custom-scheme://open",
      ]) {
        expect(targetIsWebUrl(url)).toBe(true);
      }
    });

    test("file: and javascript: are still URLs, so the default handler escape stays gated", () => {
      expect(targetIsWebUrl("file:///etc/passwd")).toBe(true);
      expect(targetIsWebUrl("javascript:alert(1)")).toBe(true);
    });

    test("odd casing and leading whitespace cannot smuggle a URL past the gate", () => {
      expect(targetIsWebUrl("HTTPS://example.com")).toBe(true);
      expect(targetIsWebUrl("MailTo:a@b.c")).toBe(true);
      expect(targetIsWebUrl("  https://example.com")).toBe(true);
      expect(targetIsWebUrl("\t\nhttps://example.com")).toBe(true);
    });

    test("filesystem paths and bare names are NOT URLs (routine opens under full)", () => {
      for (const path of [
        "TextEdit",
        "~/Desktop",
        "~",
        "/Users/x/notes.txt",
        "./relative/file",
        "../up/one",
        "notes.txt",
        "My Folder/Report.pdf",
        "/Applications/Calculator.app",
      ]) {
        expect(targetIsWebUrl(path)).toBe(false);
      }
    });

    test("empty and non-string targets are not URLs", () => {
      expect(targetIsWebUrl("")).toBe(false);
      expect(targetIsWebUrl("   ")).toBe(false);
      expect(targetIsWebUrl(undefined)).toBe(false);
      expect(targetIsWebUrl(null)).toBe(false);
      expect(targetIsWebUrl(123)).toBe(false);
      expect(targetIsWebUrl({})).toBe(false);
    });
  });

  describe("openItemTarget", () => {
    const call = (args: ToolCall["arguments"]): ToolCall => ({ id: "c1", name: "open_item", arguments: args });

    test("reads a string target argument", () => {
      expect(openItemTarget(call({ target: "https://example.com" }))).toBe("https://example.com");
      expect(openItemTarget(call({ target: "~/Desktop", app: "Finder" }))).toBe("~/Desktop");
    });

    test("returns undefined when target is absent or not a string", () => {
      expect(openItemTarget(call({ app: "TextEdit" }))).toBeUndefined();
      expect(openItemTarget(call({ target: 123 }))).toBeUndefined();
      expect(openItemTarget(call({}))).toBeUndefined();
      expect(openItemTarget({ id: "c", name: "open_item", arguments: null })).toBeUndefined();
    });
  });
});
