import { expect, test } from "bun:test";
import { browseRead } from "./tools";
import type { BrowserReadOptions, BrowserSession } from "./session";

let seenOptions: BrowserReadOptions | undefined;

const browser = {
  allows: () => true,
  allow: () => {},
  async read(url: string, options?: BrowserReadOptions) {
    seenOptions = options;
    return {
      url,
      title: "Slow Page",
      state: "page-slow",
      snapshot: '- RootWebArea "Slow Page"',
      text: "partially loaded",
      loadTimedOut: true,
    };
  },
} as unknown as BrowserSession;

test("browse_read passes a bounded load timeout and reports partial snapshots", async () => {
  const res = await browseRead.invoke({ url: "https://example.com/slow", timeoutMs: 1_500 }, { root: "/", browser });
  expect(res.ok).toBe(true);
  expect(seenOptions).toEqual({ timeoutMs: 1_500 });
  expect(res.content).toContain("partial snapshot");
  expect(res.data).toMatchObject({ loadTimedOut: true });
});
