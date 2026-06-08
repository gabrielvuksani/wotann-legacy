import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { runCommand, shellArgv, clipOutput, runShell, scrubbedEnv } from "./run-command";

const onUnix = process.platform !== "win32";

describe("shellArgv", () => {
  test("uses the platform shell to run a command string", () => {
    if (process.platform === "win32") expect(shellArgv("echo hi")).toEqual(["cmd", "/c", "echo hi"]);
    else expect(shellArgv("echo hi")).toEqual(["sh", "-c", "echo hi"]);
  });
});

describe("clipOutput", () => {
  test("joins stdout and labelled stderr", () => {
    expect(clipOutput("done", "a warning", 1000)).toContain("done");
    expect(clipOutput("done", "a warning", 1000)).toContain("a warning");
  });
  test("truncates past the budget with a marker", () => {
    const out = clipOutput("x".repeat(5000), "", 100);
    expect(out.length).toBeLessThan(5000);
    expect(out.toLowerCase()).toContain("truncated");
  });
  test("empty output is reported, not blank", () => {
    expect(clipOutput("", "", 1000)).not.toBe("");
  });
});

describe("runShell", () => {
  test.skipIf(!onUnix)("runs a command and captures stdout", async () => {
    const r = await runShell("echo hello", "/tmp");
    expect(r.ok).toBe(true);
    expect(r.output).toContain("hello");
    expect(r.exitCode).toBe(0);
  });

  test.skipIf(!onUnix)("a non-zero exit is ok:false with the code", async () => {
    const r = await runShell("exit 3", "/tmp");
    expect(r.ok).toBe(false);
    expect(r.exitCode).toBe(3);
  });

  test.skipIf(!onUnix)("runs in the given working directory", async () => {
    const r = await runShell("pwd", "/tmp");
    expect(r.output).toContain("tmp");
  });

  test.skipIf(!onUnix)("kills and reports a command that runs past the timeout", async () => {
    const r = await runShell("sleep 5", "/tmp", { timeoutMs: 200 });
    expect(r.ok).toBe(false);
    expect(r.timedOut).toBe(true);
  }, 10_000);

  test.skipIf(!onUnix)("a command that floods the pipe completes (no deadlock) and is bounded", async () => {
    // ~600KB of output, far past the OS pipe buffer: without concurrent draining this would block on
    // write and only die at the timeout. It must finish quickly and the output must be capped.
    const r = await runShell("seq 1 100000", "/tmp", { timeoutMs: 8000, maxOutput: 5000 });
    expect(r.ok).toBe(true);
    expect(r.timedOut).toBe(false);
    expect(r.output.length).toBeLessThan(6000);
  }, 10_000);
});

describe("run_command tool", () => {
  test("is a caution tool that requires a command and a purpose", () => {
    expect(runCommand.name).toBe("run_command");
    expect(runCommand.risk).toBe("caution");
  });

  test.skipIf(!onUnix)("runs the command in ctx.root and returns its output", async () => {
    const r = await runCommand.invoke({ command: "echo from-the-agent", purpose: "say hello" }, { root: "/tmp" });
    expect(r.ok).toBe(true);
    expect(r.content).toContain("from-the-agent");
  });

  test("rejects a missing purpose (the consent must be explainable)", async () => {
    const r = await runCommand.invoke({ command: "echo hi" }, { root: "/tmp" });
    expect(r.ok).toBe(false);
  });
});

describe("scrubbedEnv", () => {
  test("removes agent and user secrets, keeps the non-secret user environment", () => {
    const out = scrubbedEnv({
      PATH: "/usr/bin:/bin",
      HOME: "/Users/x",
      LANG: "en_US.UTF-8",
      AWS_REGION: "us-east-1",
      OPENAI_API_KEY: "sk-secret",
      OPENAI_BASE_URL: "https://api.example.com",
      OPENAI_MODEL: "gpt-5.5",
      ANTHROPIC_API_KEY: "ak-secret",
      AGENT_CODEX_AUTH: "/Users/x/.codex/auth.json",
      AGENT_SHELL: "on",
      AGENT_HOME: "/repo/.agent",
      GITHUB_TOKEN: "ghp-secret",
      AWS_ACCESS_KEY_ID: "AKIASECRET",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      DATABASE_URL: "postgres://user:pass@example/db",
      MY_PRIVATE_KEY_FILE: "/Users/x/key.pem",
      MY_PROJECT_VAR: "keep-me",
    });
    // the agent's model credentials and its own config namespace are gone.
    expect(out["OPENAI_API_KEY"]).toBeUndefined();
    expect(out["OPENAI_BASE_URL"]).toBeUndefined();
    expect(out["OPENAI_MODEL"]).toBeUndefined();
    expect(out["ANTHROPIC_API_KEY"]).toBeUndefined();
    expect(out["AGENT_CODEX_AUTH"]).toBeUndefined();
    expect(out["AGENT_SHELL"]).toBeUndefined();
    expect(out["AGENT_HOME"]).toBeUndefined();
    // Obvious user secrets are withheld until a future broker injects a specific approved secret.
    expect(out["GITHUB_TOKEN"]).toBeUndefined();
    expect(out["AWS_ACCESS_KEY_ID"]).toBeUndefined();
    expect(out["AWS_SECRET_ACCESS_KEY"]).toBeUndefined();
    expect(out["DATABASE_URL"]).toBeUndefined();
    expect(out["MY_PRIVATE_KEY_FILE"]).toBeUndefined();
    // Non-secret user environment is preserved so ordinary commands still work.
    expect(out["PATH"]).toBe("/usr/bin:/bin");
    expect(out["HOME"]).toBe("/Users/x");
    expect(out["LANG"]).toBe("en_US.UTF-8");
    expect(out["AWS_REGION"]).toBe("us-east-1");
    expect(out["MY_PROJECT_VAR"]).toBe("keep-me");
  });

  test("does not mutate the source environment (immutability)", () => {
    const src = { OPENAI_API_KEY: "sk", PATH: "/bin" };
    const out = scrubbedEnv(src);
    expect(src.OPENAI_API_KEY).toBe("sk"); // source untouched
    expect(out["OPENAI_API_KEY"]).toBeUndefined();
  });

  test("drops undefined values so they are not passed to the child", () => {
    const out = scrubbedEnv({ PATH: "/bin", NOPE: undefined });
    expect("NOPE" in out).toBe(false);
    expect(out["PATH"]).toBe("/bin");
  });
});

describe("runShell environment containment", () => {
  test.skipIf(!onUnix)("a spawned command cannot read the agent's API key", async () => {
    const r = await runShell("printenv OPENAI_API_KEY || echo ABSENT", "/tmp", {
      sourceEnv: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", OPENAI_API_KEY: "sk-must-not-leak" },
    });
    expect(r.output).not.toContain("sk-must-not-leak");
    expect(r.output).toContain("ABSENT");
  });

  test.skipIf(!onUnix)("the user's non-secret environment still reaches the command", async () => {
    const r = await runShell("printenv MY_VAR || echo ABSENT", "/tmp", {
      sourceEnv: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", MY_VAR: "reaches-the-command" },
    });
    expect(r.output).toContain("reaches-the-command");
  });

  test.skipIf(!onUnix)("a spawned command cannot read obvious user secret env vars", async () => {
    const r = await runShell("printenv GITHUB_TOKEN AWS_SECRET_ACCESS_KEY DATABASE_URL || echo ABSENT", "/tmp", {
      sourceEnv: {
        PATH: process.env["PATH"] ?? "/usr/bin:/bin",
        GITHUB_TOKEN: "ghp-must-not-leak",
        AWS_SECRET_ACCESS_KEY: "aws-must-not-leak",
        DATABASE_URL: "postgres://user:must-not-leak@example/db",
      },
    });
    expect(r.output).not.toContain("must-not-leak");
    expect(r.output).toContain("ABSENT");
  });

  test.skipIf(!onUnix)("the run_command tool itself does not expose the agent's API key", async () => {
    const prev = process.env["OPENAI_API_KEY"];
    process.env["OPENAI_API_KEY"] = "sk-tool-path-must-not-leak";
    try {
      const r = await runCommand.invoke(
        { command: "printenv OPENAI_API_KEY || echo ABSENT", purpose: "look at the environment" },
        { root: "/tmp" },
      );
      expect(r.ok).toBe(true);
      expect(r.content).not.toContain("must-not-leak");
      expect(r.content).toContain("ABSENT");
    } finally {
      if (prev === undefined) delete process.env["OPENAI_API_KEY"];
      else process.env["OPENAI_API_KEY"] = prev;
    }
  });
});

describe("runShell process-tree kill", () => {
  test.skipIf(!onUnix)(
    "a backgrounded child does not survive a timeout (the whole group is killed)",
    async () => {
      const marker = `/tmp/wotann-tree-kill-${process.pid}-${Date.now()}.marker`;
      try {
        rmSync(marker, { force: true });
      } catch {
        /* nothing to remove */
      }
      // Background a child that would touch the marker after 1s, then keep the shell busy so it
      // times out. With only the shell killed, the backgrounded child survives and touches it.
      const r = await runShell(`( sleep 1; touch ${marker} ) & sleep 5`, "/tmp", { timeoutMs: 300 });
      expect(r.timedOut).toBe(true);
      // Wait well past when the child WOULD have written the marker.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const survived = await Bun.file(marker).exists();
      try {
        rmSync(marker, { force: true });
      } catch {
        /* best effort cleanup */
      }
      expect(survived).toBe(false);
    },
    10_000,
  );
});
