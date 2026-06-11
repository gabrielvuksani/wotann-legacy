import { z } from "zod";
import { defineTool } from "../define";
import { runOsascript } from "./osascript";

// Smaller native conveniences that round out deep computer-use (#46 rung 1): read and write the
// clipboard, and reveal a file in Finder. The clipboard verbs change or expose user data, so they ask
// first (caution); revealing a file just opens a Finder window, so it is safe.

// Read and write the clipboard with the system tools (data passed over stdin/stdout, never spliced).
async function pbpaste(): Promise<{ ok: boolean; text?: string; error?: string }> {
  try {
    const proc = Bun.spawn(["pbpaste"], { stdout: "pipe", stderr: "pipe" });
    const stdout = new Response(proc.stdout).text();
    const stderr = new Response(proc.stderr).text();
    const code = await proc.exited;
    const [text, err] = await Promise.all([stdout, stderr]);
    if (code !== 0) return { ok: false, error: err.trim() || `pbpaste exited with code ${code}` };
    return { ok: true, text };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function pbcopy(text: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const proc = Bun.spawn(["pbcopy"], { stdin: new TextEncoder().encode(text), stderr: "pipe" });
    const stderr = new Response(proc.stderr).text();
    const code = await proc.exited;
    const err = await stderr;
    if (code !== 0) return { ok: false, error: err.trim() || `pbcopy exited with code ${code}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export const clipboardRead = defineTool({
  name: "clipboard_read",
  description:
    "Read the text currently on the user's clipboard (what they last copied). Asks first, since the " +
    "clipboard can hold private text.",
  risk: "caution",
  schema: z.object({}),
  async run() {
    const result = await pbpaste();
    if (!result.ok) return { ok: false, content: `Could not read the clipboard: ${result.error}` };
    const text = result.text ?? "";
    if (text.trim() === "") return { ok: true, content: "The clipboard is empty." };
    return { ok: true, content: text, data: { length: text.length } };
  },
});

export const clipboardWrite = defineTool({
  name: "clipboard_write",
  description: "Put text on the user's clipboard so they can paste it. Asks first; say what you are copying.",
  risk: "caution",
  schema: z.object({ text: z.string().min(1).max(100_000) }),
  async run(args) {
    const result = await pbcopy(args.text);
    if (!result.ok) return { ok: false, content: `Could not write to the clipboard: ${result.error}` };
    return { ok: true, content: "Copied to the clipboard." };
  },
});

// A fixed script: the path arrives as argv (never spliced), so any path is safe.
const REVEAL_SCRIPT = `on run argv
tell application "Finder"
reveal (POSIX file (item 1 of argv))
activate
end tell
return "ok"
end run`;

export const revealInFinder = defineTool({
  name: "reveal_in_finder",
  description: "Show a file or folder in Finder by its `path` (opens a Finder window highlighting it).",
  risk: "safe",
  schema: z.object({ path: z.string().min(1).max(4096) }),
  async run(args) {
    const result = await runOsascript(REVEAL_SCRIPT, [args.path]);
    if (!result.ok) return { ok: false, content: `Could not reveal it in Finder: ${result.error}` };
    return { ok: true, content: `Showed ${args.path} in Finder.` };
  },
});
