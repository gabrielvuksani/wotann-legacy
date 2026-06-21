import { homedir } from "node:os";
import { z } from "zod";
import { defineTool } from "../define";

/** Expand a leading ~ to the user's home directory, so "~/Desktop" works. */
export function expandHome(p: string): string {
  if (p === "~") return homedir();
  if (p.startsWith("~/")) return `${homedir()}/${p.slice(2)}`;
  return p;
}

/**
 * The OS command that opens a target (and/or launches an app) with the default handler, per
 * platform. macOS is the v1 host (`open`); Windows (`start`) and Linux (`xdg-open`) slot in behind
 * the same verb. Pure, so the argv is unit-testable without spawning anything.
 */
export function openArgv(target: string | undefined, app: string | undefined): string[] {
  switch (process.platform) {
    case "darwin":
      return ["open", ...(app ? ["-a", app] : []), ...(target ? [target] : [])];
    case "win32":
      // `start` takes a window-title arg first (empty here), then the app and/or target.
      return ["cmd", "/c", "start", "", ...(app ? [app] : []), ...(target ? [target] : [])];
    default:
      return app ? [app, ...(target ? [target] : [])] : ["xdg-open", target ?? ""];
  }
}

/** A short human phrase for what is being opened, for the result + the consent card. */
export function describeOpen(target: string | undefined, app: string | undefined): string {
  if (target && app) return `${target} in ${app}`;
  return app ?? target ?? "it";
}

/**
 * Open a file, folder, app, or URL on the user's computer with the system's default handler - the
 * first verb that acts on the wider machine, not just the workspace. A folder opens in Finder, a
 * file in its usual app, a URL in the browser; `app` launches (or opens the target with) a named
 * application. It is `caution`: under ask/read it asks before running; under full access routine opens
 * (an app, a file, a folder) run under the session grant, but a URL target still asks (it hands the
 * address to the real default browser, leaving Wotann's contained-browser egress allowlist). See
 * access/level.
 */
export const systemOpen = defineTool({
  name: "open_item",
  description:
    "Open a file, folder, app, or URL on the user's computer with the system default: a folder opens in " +
    "Finder, a file in its usual app, a URL in the browser. Optionally name an app to launch, or to open the " +
    "target with. Under ask/read it asks for confirmation; under full access routine opens (an app, a file, a " +
    "folder) run without asking, but opening a web URL still asks because it leaves the contained browser. Say " +
    "what you intend to open first.",
  risk: "caution",
  schema: z.object({
    target: z.string().min(1).optional(),
    app: z.string().min(1).optional(),
  }),
  async run(args) {
    const app = args.app;
    const target = args.target ? expandHome(args.target) : undefined;
    if (target === undefined && app === undefined) {
      return { ok: false, content: "Nothing to open - give a path, folder, URL, or an app name." };
    }
    const what = describeOpen(args.target, app);
    try {
      const proc = Bun.spawn(openArgv(target, app), { stdout: "pipe", stderr: "pipe" });
      const code = await proc.exited;
      if (code !== 0) {
        const stderr = (await new Response(proc.stderr).text()).trim();
        return { ok: false, content: `Could not open ${what}: ${stderr || `exit code ${code}`}` };
      }
      return { ok: true, content: `Opened ${what}.`, data: { target: args.target ?? null, app: app ?? null } };
    } catch (err) {
      return { ok: false, content: `Could not open ${what}: ${err instanceof Error ? err.message : String(err)}` };
    }
  },
});
