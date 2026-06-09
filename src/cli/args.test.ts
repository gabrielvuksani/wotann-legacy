import { test, expect, describe } from "bun:test";
import { parseArgs } from "./args";

describe("cli/args parseArgs", () => {
  test("a plain message", () => {
    expect(parseArgs(["find", "my", "notes"])).toEqual({ demo: false, message: "find my notes" });
  });

  test("--demo flag is consumed, not part of the message", () => {
    expect(parseArgs(["--demo", "hello", "world"])).toEqual({ demo: true, message: "hello world" });
  });

  test("--session <id> is extracted and its value is not part of the message", () => {
    expect(parseArgs(["--session", "abc", "summarize", "this"])).toEqual({
      demo: false,
      sessionArg: "abc",
      message: "summarize this",
    });
  });

  test("--demo and --session together", () => {
    expect(parseArgs(["--demo", "--session", "s1", "go"])).toEqual({
      demo: true,
      sessionArg: "s1",
      message: "go",
    });
  });

  test("no --session means no sessionArg (caller assigns a fresh id)", () => {
    expect(parseArgs(["hi"]).sessionArg).toBeUndefined();
  });

  test("empty argv yields an empty message", () => {
    expect(parseArgs([]).message).toBe("");
  });

  test("--repl is parsed and absent otherwise", () => {
    expect(parseArgs(["--repl"]).repl).toBe(true);
    expect(parseArgs(["hi"]).repl).toBeUndefined();
  });

  test("--memories is parsed and absent otherwise", () => {
    expect(parseArgs(["--memories"]).memories).toBe(true);
    expect(parseArgs(["hi"]).memories).toBeUndefined();
  });

  test("--activity is parsed, optionally with --session, and absent otherwise", () => {
    expect(parseArgs(["--activity"]).activity).toBe(true);
    expect(parseArgs(["--activity", "--session", "s1"])).toEqual({ demo: false, activity: true, sessionArg: "s1", message: "" });
    expect(parseArgs(["hi"]).activity).toBeUndefined();
  });
});
