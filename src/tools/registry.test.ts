import { test, expect, describe } from "bun:test";
import { z } from "zod";

import { defineTool } from "./define";
import { createRegistry } from "./registry";

const echo = defineTool({
  name: "echo",
  description: "echo back the message",
  risk: "safe",
  schema: z.object({ msg: z.string() }),
  async run(args) {
    return { ok: true, content: args.msg };
  },
});

const boom = defineTool({
  name: "boom",
  description: "always throws",
  risk: "caution",
  schema: z.object({}),
  async run() {
    throw new Error("kaboom");
  },
});

const ctx = { root: "/tmp" };

describe("tools/registry + define", () => {
  test("lists, gets, and reports membership", () => {
    const reg = createRegistry([echo, boom]);
    expect(reg.list().map((t) => t.name).sort()).toEqual(["boom", "echo"]);
    expect(reg.get("echo")?.name).toBe("echo");
    expect(reg.has("echo")).toBe(true);
    expect(reg.has("nope")).toBe(false);
  });

  test("riskOf returns the tool's risk, and destructive for unknown tools (fail safe)", () => {
    const reg = createRegistry([echo, boom]);
    expect(reg.riskOf("echo")).toBe("safe");
    expect(reg.riskOf("boom")).toBe("caution");
    expect(reg.riskOf("unknown")).toBe("destructive");
  });

  test("duplicate tool names are rejected at construction", () => {
    expect(() => createRegistry([echo, echo])).toThrow(/duplicate/);
  });

  test("provider-illegal tool names (e.g. with a dot) are rejected at construction", () => {
    const dotted = defineTool({
      name: "files.search",
      description: "illegal name",
      risk: "safe",
      schema: z.object({}),
      async run() {
        return { ok: true, content: "" };
      },
    });
    expect(() => createRegistry([dotted])).toThrow(/invalid tool name/);
  });

  test("invoke validates arguments at the boundary", async () => {
    const reg = createRegistry([echo]);
    const res = await reg.get("echo")!.invoke({ wrong: 1 }, ctx);
    expect(res.ok).toBe(false);
    expect(res.content).toContain("invalid arguments");
  });

  test("invoke converts a thrown error into a failed result and never throws", async () => {
    const reg = createRegistry([boom]);
    const res = await reg.get("boom")!.invoke({}, ctx);
    expect(res.ok).toBe(false);
    expect(res.content).toContain("kaboom");
  });

  test("invoke runs a valid tool", async () => {
    const reg = createRegistry([echo]);
    expect(await reg.get("echo")!.invoke({ msg: "hi" }, ctx)).toEqual({ ok: true, content: "hi" });
  });
});
