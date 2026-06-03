import { test, expect, describe } from "bun:test";
import { isCodexCliAvailable, runCodexLogin } from "./codex-login";

describe("providers/codex-login", () => {
  test("isCodexCliAvailable reflects the locator", () => {
    expect(isCodexCliAvailable({ locate: () => "/usr/bin/codex" })).toBe(true);
    expect(isCodexCliAvailable({ locate: () => null })).toBe(false);
  });

  test("runCodexLogin throws a helpful install hint when the CLI is missing", async () => {
    await expect(runCodexLogin({}, { locate: () => null })).rejects.toThrow(/Codex CLI isn't installed/);
  });

  test("runCodexLogin returns true on exit 0 and false otherwise", async () => {
    const ok = await runCodexLogin(
      {},
      { locate: () => "/x/codex", spawn: () => ({ exited: Promise.resolve(0) }) },
    );
    expect(ok).toBe(true);

    const bad = await runCodexLogin(
      {},
      { locate: () => "/x/codex", spawn: () => ({ exited: Promise.resolve(1) }) },
    );
    expect(bad).toBe(false);
  });

  test("device-auth passes the --device-auth flag", async () => {
    let argv: string[] = [];
    await runCodexLogin(
      { deviceAuth: true },
      {
        locate: () => "/x/codex",
        spawn: (a) => {
          argv = a;
          return { exited: Promise.resolve(0) };
        },
      },
    );
    expect(argv).toEqual(["/x/codex", "login", "--device-auth"]);
  });
});
