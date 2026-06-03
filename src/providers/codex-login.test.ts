import { test, expect, describe } from "bun:test";
import {
  isCodexCliAvailable,
  runCodexLogin,
  parseCodexVersion,
  installCodexCli,
} from "./codex-login";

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

  test("parseCodexVersion extracts the semver from --version output", () => {
    expect(parseCodexVersion("codex-cli 0.131.0")).toBe("0.131.0");
    expect(parseCodexVersion("codex 1.2.34 (build abc)")).toBe("1.2.34");
    expect(parseCodexVersion("no version here")).toBeNull();
  });

  test("installCodexCli prefers brew, then npm, and errors if neither exists", async () => {
    const calls: string[][] = [];
    const spawn = (a: string[]) => {
      calls.push(a);
      return { exited: Promise.resolve(0) };
    };

    await installCodexCli({ locate: (c) => (c === "brew" ? "/b/brew" : null), spawn });
    expect(calls[0]).toEqual(["/b/brew", "install", "codex"]);

    calls.length = 0;
    await installCodexCli({ locate: (c) => (c === "npm" ? "/n/npm" : null), spawn });
    expect(calls[0]).toEqual(["/n/npm", "install", "-g", "@openai/codex"]);

    await expect(installCodexCli({ locate: () => null })).rejects.toThrow(/manually/);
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
