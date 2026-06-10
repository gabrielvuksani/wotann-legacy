import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  mergeAllowlists,
  mutateBrowserAllowlist,
  normalizeAllowlistHost,
  normalizeAllowlistHosts,
  readBrowserAllowlist,
} from "./allowlist-store";

describe("browser/allowlist-store", () => {
  test("normalizes host and URL input while refusing internal targets", () => {
    expect(normalizeAllowlistHost("Example.COM/path")).toBe("example.com");
    expect(normalizeAllowlistHost("https://Docs.Example.com/a")).toBe("docs.example.com");
    expect(normalizeAllowlistHost("file:///tmp/secret")).toBeNull();
    expect(normalizeAllowlistHost("localhost:7777")).toBeNull();
    expect(normalizeAllowlistHost("http://127.0.0.1:7777")).toBeNull();
    expect(normalizeAllowlistHost("https://192.168.1.10")).toBeNull();
  });

  test("dedupes and sorts normalized hosts", () => {
    expect(normalizeAllowlistHosts(["Example.com", "https://example.com/a", "docs.example.com"])).toEqual([
      "docs.example.com",
      "example.com",
    ]);
    expect(mergeAllowlists(["example.com"], ["docs.example.com", "example.com"])).toEqual([
      "docs.example.com",
      "example.com",
    ]);
  });

  test("concurrent mutations are serialized - neither edit is lost", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-browser-allowlist-race-"));
    const path = join(dir, "browser-allowlist.json");
    try {
      await Promise.all([
        mutateBrowserAllowlist(path, (store) => ({ hosts: [...store.hosts, "a.example.com"] })),
        mutateBrowserAllowlist(path, (store) => ({ hosts: [...store.hosts, "b.example.com"] })),
      ]);
      expect((await readBrowserAllowlist(path)).hosts).toEqual(["a.example.com", "b.example.com"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("missing store reads as empty; mutation writes an atomic normalized document", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-browser-allowlist-"));
    const path = join(dir, "browser-allowlist.json");
    try {
      expect(await readBrowserAllowlist(path)).toEqual({ hosts: [] });
      const written = await mutateBrowserAllowlist(path, (store) => ({
        hosts: [...store.hosts, "Example.com", "https://Docs.Example.com/a"],
      }));
      expect(written.hosts).toEqual(["docs.example.com", "example.com"]);
      expect(await readBrowserAllowlist(path)).toEqual(written);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("corrupt JSON is surfaced loudly", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-browser-allowlist-"));
    const path = join(dir, "browser-allowlist.json");
    try {
      await writeFile(path, "{", "utf8");
      await expect(readBrowserAllowlist(path)).rejects.toThrow("not valid JSON");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
