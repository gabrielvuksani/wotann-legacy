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

  test("installCodexCli prefers the official installer, then brew, then npm, and errors if none exist", async () => {
    const calls: Array<{ argv: string[]; env?: Record<string, string> }> = [];
    const spawn = (a: string[], opts?: { env?: Record<string, string> }) => {
      calls.push({ argv: a, env: opts?.env });
      return { exited: Promise.resolve(0) };
    };

    await installCodexCli({
      locate: (c) => (c === "curl" ? "/c/curl" : c === "sh" ? "/s/sh" : null),
      spawn,
    });
    expect(calls[0]?.argv[0]).toBe("/s/sh");
    expect(calls[0]?.argv[2]).toContain("https://chatgpt.com/codex/install.sh");
    expect(calls[0]?.env?.["CODEX_NON_INTERACTIVE"]).toBe("1");
    expect(calls[0]?.env?.["CURL_BIN"]).toBe("/c/curl");

    calls.length = 0;
    await installCodexCli({ locate: (c) => (c === "brew" ? "/b/brew" : null), spawn });
    expect(calls[0]?.argv).toEqual(["/b/brew", "install", "codex"]);

    calls.length = 0;
    await installCodexCli({ locate: (c) => (c === "npm" ? "/n/npm" : null), spawn });
    expect(calls[0]?.argv).toEqual(["/n/npm", "install", "-g", "@openai/codex"]);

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

  test("access-token sign-in consumes CODEX_ACCESS_TOKEN without putting it in argv", async () => {
    const previous = process.env["CODEX_ACCESS_TOKEN"];
    process.env["CODEX_ACCESS_TOKEN"] = "secret-access-token";
    let argv: string[] = [];
    let env: Record<string, string> | undefined;
    try {
      await runCodexLogin(
        { accessTokenFromEnv: true },
        {
          locate: (c) => (c === "codex" ? "/x/codex" : c === "sh" ? "/bin/sh" : null),
          spawn: (a, opts) => {
            argv = a;
            env = opts?.env;
            return { exited: Promise.resolve(0) };
          },
        },
      );
      expect(argv[0]).toBe("/bin/sh");
      expect(argv[2]).toContain("--with-access-token");
      expect(JSON.stringify(argv)).not.toContain("secret-access-token");
      expect(env?.["CODEX_ACCESS_TOKEN"]).toBe("secret-access-token");
      expect(env?.["CODEX_BIN"]).toBe("/x/codex");
    } finally {
      if (previous === undefined) delete process.env["CODEX_ACCESS_TOKEN"];
      else process.env["CODEX_ACCESS_TOKEN"] = previous;
    }
  });

  test("access-token sign-in fails clearly when CODEX_ACCESS_TOKEN is absent", async () => {
    const previous = process.env["CODEX_ACCESS_TOKEN"];
    delete process.env["CODEX_ACCESS_TOKEN"];
    try {
      await expect(
        runCodexLogin(
          { accessTokenFromEnv: true },
          { locate: (c) => (c === "codex" ? "/x/codex" : c === "sh" ? "/bin/sh" : null) },
        ),
      ).rejects.toThrow(/CODEX_ACCESS_TOKEN/);
    } finally {
      if (previous !== undefined) process.env["CODEX_ACCESS_TOKEN"] = previous;
    }
  });
});
