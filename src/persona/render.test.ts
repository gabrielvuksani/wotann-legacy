import { test, expect, describe } from "bun:test";

import { renderPersona } from "./render";
import { DEFAULT_PERSONA } from "./defaults";
import type { Persona } from "./types";

describe("persona/render", () => {
  test("renders the default persona into a usable prompt fragment", () => {
    const out = renderPersona(DEFAULT_PERSONA);
    expect(out).toContain("personal assistant");
    expect(out.toLowerCase()).toContain("honest");
    expect(out).toContain("plain-spoken");
  });

  test("uses the name when present", () => {
    const named: Persona = { ...DEFAULT_PERSONA, identity: { name: "Ada", role: "your assistant" } };
    expect(renderPersona(named)).toContain("You are Ada, your assistant.");
  });

  test("omits the name cleanly when unnamed (no empty-name artifact)", () => {
    const out = renderPersona(DEFAULT_PERSONA);
    expect(out.startsWith("You are a personal assistant")).toBe(true);
    expect(out).not.toContain("You are , ");
  });

  test("is deterministic", () => {
    expect(renderPersona(DEFAULT_PERSONA)).toBe(renderPersona(DEFAULT_PERSONA));
  });

  test("a persona with no values still renders a sane minimal prompt", () => {
    const bare: Persona = {
      identity: { name: "", role: "an assistant" },
      soul: { values: [] },
      voice: { tone: "neutral", audience: "users" },
    };
    const out = renderPersona(bare);
    expect(out).toContain("You are an assistant.");
    expect(out).not.toContain("principles");
  });
});
