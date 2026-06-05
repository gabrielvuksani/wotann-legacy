import { describe, expect, test } from "bun:test";
import { runOsascript } from "./osascript";

const onDarwin = process.platform === "darwin";

// The runner shells out to /usr/bin/osascript, which only exists on macOS. The injection-safety
// property it guarantees can only be proven by actually running osascript, so these are gated to
// darwin (the v1 host). The feature itself is darwin-only (macosTools() returns [] elsewhere).
describe("runOsascript", () => {
  const ECHO = "on run argv\nif (count of argv) is 0 then return \"\"\nreturn item 1 of argv\nend run";

  test.skipIf(!onDarwin)("passes an argument through argv and returns it", async () => {
    const r = await runOsascript(ECHO, ["hello world"]);
    expect(r.ok).toBe(true);
    expect(r.output).toBe("hello world");
  });

  test.skipIf(!onDarwin)("treats a malicious argument as data, never as script (no AppleScript injection)", async () => {
    // If args were spliced into the script text, this payload would break out and run a shell command
    // that touches a sentinel file. Passed through argv it is inert: it returns verbatim AND the file
    // is never created - proof the data never becomes code.
    const sentinel = `/tmp/wotann-osascript-injection-${process.pid}.flag`;
    const { rm } = await import("node:fs/promises");
    await rm(sentinel, { force: true });
    const evil = `x" & (do shell script "touch ${sentinel}") & "y`;
    try {
      const r = await runOsascript(ECHO, [evil]);
      expect(r.ok).toBe(true);
      expect(r.output).toBe(evil);
      expect(await Bun.file(sentinel).exists()).toBe(false);
    } finally {
      await rm(sentinel, { force: true });
    }
  });

  test.skipIf(!onDarwin)("maps several arguments to argv positions in order", async () => {
    const script = "on run argv\nreturn (item 2 of argv) & \"|\" & (item 3 of argv)\nend run";
    const r = await runOsascript(script, ["a", "b", "c"]);
    expect(r.output).toBe("b|c");
  });

  test.skipIf(!onDarwin)("reports a script error as ok:false with the message", async () => {
    const r = await runOsascript('on run argv\nerror "boom"\nend run', []);
    expect(r.ok).toBe(false);
    expect(r.error ?? "").toContain("boom");
  });

  test.skipIf(!onDarwin)("kills and reports a script that runs past the timeout", async () => {
    const r = await runOsascript("on run argv\ndelay 5\nreturn \"done\"\nend run", [], { timeoutMs: 250 });
    expect(r.ok).toBe(false);
    expect((r.error ?? "").toLowerCase()).toContain("timed out");
  }, 10_000);
});
