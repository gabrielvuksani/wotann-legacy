import { z } from "zod";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineTool } from "../define";

// Deep computer-use, rung 3 (#46): drive any app's native UI through the Accessibility API and
// synthesized input. The daemon spawns the Swift sidecar (wotann-cu) per command - the desktop analogue
// of the osascript runner - so the cross-platform brain stays clean and the Mac-native hands live behind
// a small JSON protocol. Read the screen, then act on an element by role + title, the same shape as the
// browser's a11y perception. Every verb is caution and ALWAYS asks first (even at Full access), like
// opening an off-allowlist site: a permission level never silently lets the agent operate your screen.

interface CuResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly app?: string;
  readonly elements?: ReadonlyArray<{ role: string; name: string; depth: number; x?: number; y?: number }>;
  readonly acted?: string;
  readonly needsPermission?: string;
}

const TIMEOUT_MS = 20_000;

// The sidecar binary: set by the app when it spawns the daemon (bundled or dev path), else the dev build
// under the repo. If it is missing we say so cleanly rather than letting the agent assume it acted.
function sidecarPath(): string {
  return process.env["AGENT_CU_BIN"] ?? join(process.cwd(), "apps/macos/.build/debug/wotann-cu");
}

async function runCu(command: Record<string, unknown>): Promise<CuResult> {
  const bin = sidecarPath();
  if (!existsSync(bin)) {
    return { ok: false, error: "The computer-use helper is not installed on this Mac yet." };
  }
  try {
    const proc = Bun.spawn([bin, JSON.stringify(command)], { stdout: "pipe", stderr: "pipe" });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      proc.kill();
    }, TIMEOUT_MS);
    const code = await proc.exited;
    clearTimeout(timer);
    if (timedOut) {
      void proc.stdout.cancel?.();
      void proc.stderr.cancel?.();
      return { ok: false, error: `the screen action timed out after ${TIMEOUT_MS}ms` };
    }
    const out = (await new Response(proc.stdout).text()).trim();
    if (code !== 0 && out === "") {
      const err = (await new Response(proc.stderr).text()).trim();
      return { ok: false, error: err || `the helper exited with code ${code}` };
    }
    return JSON.parse(out) as CuResult;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// Turn the sidecar's flat element list into a readable, indented outline (role + name), capped so a busy
// app does not flood the turn. The model reads this the way it reads the browser's accessibility outline.
function formatScreen(result: CuResult): string {
  const elements = result.elements ?? [];
  if (elements.length === 0) return `No readable elements in ${result.app ?? "the app"}.`;
  const lines = elements.slice(0, 120).map((el) => {
    const indent = "  ".repeat(Math.min(el.depth, 8));
    const name = el.name ? ` "${el.name}"` : "";
    return `${indent}${el.role}${name}`;
  });
  return `Screen of ${result.app ?? "the app"}:\n${lines.join("\n")}`;
}

// A consistent failure message, surfacing the macOS permission ask when that is the cause.
function failure(result: CuResult, fallback: string): { ok: false; content: string } {
  if (result.needsPermission === "accessibility") {
    return {
      ok: false,
      content:
        "I need Accessibility permission to do that. Grant Wotann access under System Settings > " +
        "Privacy & Security > Accessibility, then try again.",
    };
  }
  return { ok: false, content: result.error ? `${fallback}: ${result.error}` : fallback };
}

export const desktopRead = defineTool({
  name: "desktop_read",
  description:
    "Read what is currently on the screen in a Mac app (its accessibility tree: the buttons, fields, " +
    "and text, by role and name), so you can decide what to do. Optionally name an `app` (else the " +
    "frontmost one). This reads the user's screen, so it asks first; say which app you are looking at.",
  risk: "caution",
  schema: z.object({ app: z.string().max(120).optional() }),
  async run(args) {
    const result = await runCu({ cmd: "ax_tree", app: args.app });
    if (!result.ok) return failure(result, "Could not read the screen");
    return { ok: true, content: formatScreen(result), data: { app: result.app ?? "the app" } };
  },
});

export const desktopClick = defineTool({
  name: "desktop_click",
  description:
    "Click an element on the screen by its `role` (e.g. AXButton) and/or `title` (its visible label), " +
    "after reading the screen with desktop_read. Acts on the frontmost app. Asks first; say what you " +
    "are clicking and why.",
  risk: "caution",
  schema: z
    .object({ role: z.string().max(60).optional(), title: z.string().max(200).optional() })
    .refine((a) => a.role !== undefined || a.title !== undefined, "give a role or a title to click"),
  async run(args) {
    const result = await runCu({ cmd: "ax_click", role: args.role, title: args.title });
    if (!result.ok) return failure(result, "Could not click that");
    const what = args.title ?? args.role ?? "the element";
    return { ok: true, content: `${result.acted ?? "Clicked"} ${what} in ${result.app ?? "the app"}.` };
  },
});

export const desktopType = defineTool({
  name: "desktop_type",
  description:
    "Type text into whatever is focused on the screen (after clicking a field with desktop_click). " +
    "Asks first; say what you are typing.",
  risk: "caution",
  schema: z.object({ text: z.string().min(1).max(5000) }),
  async run(args) {
    const result = await runCu({ cmd: "type", text: args.text });
    if (!result.ok) return failure(result, "Could not type that");
    return { ok: true, content: `Typed the text.` };
  },
});

export const desktopKey = defineTool({
  name: "desktop_key",
  description:
    "Press a single named key on the screen: return, tab, space, delete, escape, up, down, left, right. " +
    "For submitting a form or moving focus. Asks first.",
  risk: "caution",
  schema: z.object({
    key: z.enum(["return", "enter", "tab", "space", "delete", "backspace", "escape", "esc", "up", "down", "left", "right"]),
  }),
  async run(args) {
    const result = await runCu({ cmd: "key", key: args.key });
    if (!result.ok) return failure(result, "Could not press that key");
    return { ok: true, content: `Pressed ${args.key}.` };
  },
});
