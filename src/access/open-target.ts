import type { Json } from "../shared/json";
import type { ToolCall } from "../core/types";

/**
 * Whether an open target is a URL / web scheme rather than a filesystem path. On macOS `open <url>`
 * hands the URL to the user's REAL default browser, which leaves Wotann's contained-Chrome default-deny
 * egress allowlist - the #1 moat. So a URL open is a containment escape that must keep asking even under
 * full access, exactly as credentials and money still gate under full. A bare path, `~`, `.`, `..`, or
 * `/...` has no scheme and is NOT a URL: opening a file, folder, or app is the routine work Full covers.
 *
 * Detection is by scheme prefix only (RFC 3986: a letter, then letters/digits/`+`/`-`/`.`, then `:`),
 * and it is deliberately fail-closed - case-insensitive and tolerant of leading whitespace, so
 * `HTTPS://x` or `  https://x` are still caught. The only mismatches it can produce are over-matches
 * toward "URL" (e.g. a Windows `C:\` drive path), which merely add a prompt; any odd input that breaks
 * this prefix also breaks the OS URL handler, so a miss degrades to a path open, never a silent
 * browser navigation.
 */
const WEB_SCHEME = /^\s*[a-z][a-z0-9+.-]*:/i;

/** True when `target` is a string carrying a URL/web scheme (the contained-browser egress escape). */
export function targetIsWebUrl(target: unknown): boolean {
  return typeof target === "string" && WEB_SCHEME.test(target);
}

/** Read a string `target` argument from a tool call, or undefined when it is absent or not a string. */
export function openItemTarget(call: ToolCall): string | undefined {
  const args: Json = call.arguments;
  if (typeof args !== "object" || args === null || Array.isArray(args)) return undefined;
  const target = (args as { readonly target?: Json }).target;
  return typeof target === "string" ? target : undefined;
}
