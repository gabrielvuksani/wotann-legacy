import { test, expect, describe } from "bun:test";

import { accessOfSession, toolAllowed, approverFor, preapprovedRecipeScopeOfSession, renderAccessNote, ACCESS_SET } from "./level";
import type { SessionEvent } from "../sessions/types";
import type { ToolCall } from "../core/types";

let seq = 0;
function ev(kind: string, data: SessionEvent["data"]): SessionEvent {
  seq += 1;
  return { seq, at: `2026-06-04T00:00:0${seq % 10}.000Z`, kind, data };
}

function call(name: string, args: ToolCall["arguments"] = {}): ToolCall {
  return { id: "c1", name, arguments: args };
}

describe("access/level", () => {
  describe("accessOfSession", () => {
    test("defaults to ask with no access event", () => {
      expect(accessOfSession([])).toBe("ask");
      expect(accessOfSession([ev("user_message", { text: "hi" })])).toBe("ask");
    });

    test("the latest access_set wins", () => {
      const events = [ev(ACCESS_SET, { level: "read" }), ev(ACCESS_SET, { level: "autopilot" })];
      expect(accessOfSession(events)).toBe("autopilot");
    });

    test("a malformed or unknown level is ignored, keeping the prior valid one", () => {
      const events = [ev(ACCESS_SET, { level: "read" }), ev(ACCESS_SET, { level: "bogus" })];
      expect(accessOfSession(events)).toBe("read");
    });
  });

  describe("preapprovedRecipeScopeOfSession", () => {
    test("reads the latest preapproved recipe goal-run scope", () => {
      const events = [
        ev("goal_run", { goalId: "g1", recipeId: "r1", recipeName: "Draft ticket", recipePreapprovedAt: "t1" }),
        ev("goal_run", { goalId: "g2", recipeId: "r2", recipeName: "Send update", recipePreapprovedAt: "t2" }),
      ];

      expect(preapprovedRecipeScopeOfSession(events)).toEqual({
        recipeId: "r2",
        recipeName: "Send update",
        preapprovedAt: "t2",
      });
    });
  });

  describe("toolAllowed", () => {
    test("read-only exposes only safe tools", () => {
      expect(toolAllowed("read", "safe")).toBe(true);
      expect(toolAllowed("read", "caution")).toBe(false);
      expect(toolAllowed("read", "destructive")).toBe(false);
    });

    test("ask, full, and autopilot expose every tool (consent governs use)", () => {
      for (const risk of ["safe", "caution", "destructive"] as const) {
        expect(toolAllowed("ask", risk)).toBe(true);
        expect(toolAllowed("full", risk)).toBe(true);
        expect(toolAllowed("autopilot", risk)).toBe(true);
      }
    });
  });

  describe("approverFor", () => {
    test("full auto-approves an in-sandbox action without consulting the user", async () => {
      let consulted = false;
      const base = () => {
        consulted = true;
        return false;
      };
      const approve = approverFor("full", base);
      expect(await approve(call("files_write"), "caution")).toBe(true);
      expect(consulted).toBe(false);
    });

    test("full frees web navigation: open_website auto-approves with no prompt (the autonomy grant)", async () => {
      const seen: string[] = [];
      const base = (c: ToolCall) => {
        seen.push(c.name);
        return false;
      };
      const approve = approverFor("full", base);
      // A brand-new public host navigation is allowed without ever consulting the consent gate.
      expect(await approve(call("open_website", { host: "brand-new-site.example" }), "caution")).toBe(true);
      expect(seen).toEqual([]);
    });

    test("ask STILL prompts before opening a new site (the consent levels are unchanged)", async () => {
      const seen: string[] = [];
      const base = (c: ToolCall) => {
        seen.push(c.name);
        return false;
      };
      expect(await approverFor("ask", base)(call("open_website", { host: "brand-new-site.example" }), "caution")).toBe(false);
      expect(await approverFor("read", base)(call("open_website", { host: "brand-new-site.example" }), "caution")).toBe(false);
      expect(seen).toEqual(["open_website", "open_website"]);
    });

    test("full auto-approves launching an app without a prompt (the dogfood bug: open TextEdit)", async () => {
      const seen: string[] = [];
      const base = (c: ToolCall) => {
        seen.push(c.name);
        return false;
      };
      const approve = approverFor("full", base);
      // The exact shapes behind "Open TextEdit in TextEdit" - launching an app is routine under full.
      expect(await approve(call("open_item", { app: "TextEdit" }), "caution")).toBe(true);
      expect(await approve(call("open_item", { target: "TextEdit", app: "TextEdit" }), "caution")).toBe(true);
      expect(seen).toEqual([]);
    });

    test("full auto-approves opening a file or folder path without a prompt", async () => {
      const seen: string[] = [];
      const base = (c: ToolCall) => {
        seen.push(c.name);
        return false;
      };
      const approve = approverFor("full", base);
      expect(await approve(call("open_item", { target: "~/Desktop" }), "caution")).toBe(true);
      expect(await approve(call("open_item", { target: "/Users/x/notes.txt" }), "caution")).toBe(true);
      expect(seen).toEqual([]);
    });

    test("full STILL prompts to open a web URL: open_item hands it to the real browser, escaping containment", async () => {
      const seen: string[] = [];
      const base = (c: ToolCall) => {
        seen.push(c.name);
        return false;
      };
      const approve = approverFor("full", base);
      expect(await approve(call("open_item", { target: "https://example.com" }), "caution")).toBe(false);
      expect(await approve(call("open_item", { target: "http://x" }), "caution")).toBe(false);
      expect(await approve(call("open_item", { target: "mailto:a@b.c" }), "caution")).toBe(false);
      // Even with an app named, a URL target still leaves the contained browser, so it still asks.
      expect(await approve(call("open_item", { target: "https://example.com", app: "Safari" }), "caution")).toBe(false);
      expect(seen).toEqual(["open_item", "open_item", "open_item", "open_item"]);
    });

    test("full auto-approves finder_open_selection (user-picked Finder files, never a URL)", async () => {
      const seen: string[] = [];
      const approve = approverFor("full", (c) => {
        seen.push(c.name);
        return false;
      });
      expect(await approve(call("finder_open_selection", {}), "caution")).toBe(true);
      expect(seen).toEqual([]);
    });

    test("autopilot mirrors full for opens: app/file auto-approve, a URL still prompts", async () => {
      const seen: string[] = [];
      const approve = approverFor("autopilot", (c) => {
        seen.push(c.name);
        return false;
      });
      expect(await approve(call("open_item", { target: "/Applications/Calculator.app" }), "caution")).toBe(true);
      expect(await approve(call("open_item", { app: "TextEdit" }), "caution")).toBe(true);
      expect(await approve(call("finder_open_selection", {}), "caution")).toBe(true);
      expect(await approve(call("open_item", { target: "https://example.com" }), "caution")).toBe(false);
      expect(seen).toEqual(["open_item"]);
    });

    test("ask and read still prompt for every open_item (app, file, AND url) and finder_open_selection", async () => {
      for (const level of ["ask", "read"] as const) {
        const seen: string[] = [];
        const approve = approverFor(level, (c) => {
          seen.push(c.name);
          return true;
        });
        expect(await approve(call("open_item", { app: "TextEdit" }), "caution")).toBe(true);
        expect(await approve(call("open_item", { target: "~/Desktop" }), "caution")).toBe(true);
        expect(await approve(call("open_item", { target: "https://example.com" }), "caution")).toBe(true);
        expect(await approve(call("finder_open_selection", {}), "caution")).toBe(true);
        expect(seen).toEqual(["open_item", "open_item", "open_item", "finder_open_selection"]);
      }
    });

    test("full still prompts for high-stakes browser writes", async () => {
      const seen: string[] = [];
      const base = (c: ToolCall) => {
        seen.push(c.name);
        return false;
      };
      const approve = approverFor("full", base);

      expect(
        await approve(
          call("browse_type", { role: "textbox", name: "Password", text: "secret", pageState: "p1", sensitive: true }),
          "caution",
        ),
      ).toBe(false);
      expect(seen).toEqual(["browse_type"]);
    });

    test("autopilot frees web navigation and routine work but keeps high-stakes writes gated", async () => {
      const seen: string[] = [];
      const approve = approverFor("autopilot", (c) => {
        seen.push(c.name);
        return false;
      });

      expect(await approve(call("files_write", { path: "notes.txt", content: "draft" }), "caution")).toBe(true);
      // Web navigation is now free under autopilot too (no prompt) ...
      expect(await approve(call("open_website", { host: "brand-new-site.example" }), "caution")).toBe(true);
      // ... but a sensitive/credential browser write still routes to the human loop.
      expect(
        await approve(
          call("browse_type", { role: "textbox", name: "Password", text: "secret", pageState: "p1", sensitive: true }),
          "caution",
        ),
      ).toBe(false);
      expect(seen).toEqual(["browse_type"]);
    });

    test("autopilot can auto-approve a narrow browser commit from a preapproved recipe", async () => {
      const seen: string[] = [];
      const approve = approverFor("autopilot", (c) => {
        seen.push(c.name);
        return false;
      }, { preapprovedRecipe: { recipeId: "r1", recipeName: "Send ticket", preapprovedAt: "now" } });

      expect(
        await approve(
          call("browse_execute", {
            intent: "Send the support ticket",
            steps: [{ action: "click", role: "button", name: "Send ticket" }],
          }),
          "caution",
        ),
      ).toBe(true);
      expect(
        await approve(
          call("browse_execute", {
            intent: "Place order",
            steps: [{ action: "click", role: "button", name: "Place order" }],
          }),
          "caution",
        ),
      ).toBe(false);
      expect(seen).toEqual(["browse_execute"]);
    });


    test("full still prompts for hard-to-undo shell commands", async () => {
      let consulted = false;
      const approve = approverFor("full", () => {
        consulted = true;
        return true;
      });

      expect(
        await approve(
          call("run_command", { command: "git reset --hard HEAD~1", purpose: "Reset the repository hard" }),
          "caution",
        ),
      ).toBe(true);
      expect(consulted).toBe(true);
    });

    test("read denies an in-sandbox non-safe action but still prompts to open a website", async () => {
      let consulted = false;
      const base = () => {
        consulted = true;
        return true;
      };
      const approve = approverFor("read", base);
      expect(await approve(call("files_write"), "caution")).toBe(false);
      expect(consulted).toBe(false);
      expect(await approve(call("open_website"), "caution")).toBe(true);
      expect(consulted).toBe(true);
    });

    test("ask delegates every decision to the base approver (the real consent gate)", async () => {
      const seen: string[] = [];
      const base = (c: ToolCall) => {
        seen.push(c.name);
        return true;
      };
      const approve = approverFor("ask", base);
      await approve(call("files_write"), "caution");
      await approve(call("open_website"), "caution");
      expect(seen).toEqual(["files_write", "open_website"]);
    });
  });

  describe("renderAccessNote", () => {
    test("ask has no note; read and full each explain the bounds", () => {
      expect(renderAccessNote("ask")).toBeNull();
      expect(renderAccessNote("read")).toContain("read-only");
      expect(renderAccessNote("full")).toContain("full access");
      expect(renderAccessNote("full")).toContain("session-level approval");
      expect(renderAccessNote("autopilot")).toContain("started by Autopilot");
      expect(renderAccessNote("autopilot")).toContain("session-level approval");
    });
  });
});
