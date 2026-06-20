import { z } from "zod";

import { defineTool } from "../tools/define";
import type { ToolContext, ToolResult } from "../tools/types";
import { pageStateField, requireFreshPageState } from "./fresh-state";
import { browserEntryNeedsSensitiveAck } from "./sensitive";
import { toStageFrame } from "./stage";
import { isBlockedNavigation, blockedNavigationResult } from "./blocked-navigation";

const fieldTarget = z.object({
  role: z.string().min(1).describe("Accessibility role of the field from the latest page outline (e.g. 'textbox')."),
  name: z.string().min(1).describe("Accessible name of the field from the latest page outline (e.g. 'Username' or 'Password')."),
});

/** The host of a URL for a user-facing message (never the secret). Best-effort. */
function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** Loose, fail-closed correspondence between an AX accessible name and an extracted field label. */
function labelsCorrespond(extractLabel: string, axName: string): boolean {
  const a = extractLabel.trim().toLowerCase().replace(/\s+/g, " ");
  const b = axName.trim().toLowerCase().replace(/\s+/g, " ");
  if (a.length === 0 || b.length === 0) return false;
  return a === b || a.includes(b) || b.includes(a);
}

/**
 * Verify, against the page's ACTUAL field types (browser-authoritative via extract), that the field the
 * model named as the password target is a real masked `<input type="password">`. This is prompt-injection
 * defense in depth: it stops a model from naming a VISIBLE field as the password target, which would let
 * the secret be typed in plaintext and read back via a screenshot. Fails CLOSED - any doubt refuses.
 */
async function passwordTargetIsMasked(
  browser: NonNullable<ToolContext["browser"]>,
  passwordField: { readonly role: string; readonly name: string },
): Promise<boolean> {
  try {
    const fields = await browser.extract("fields", 60);
    return fields.items.some(
      (f) => (f["type"] ?? "").toLowerCase() === "password" && labelsCorrespond(f["label"] ?? "", passwordField.name),
    );
  } catch {
    return false;
  }
}

function refusalFor(reason: string, host: string): string {
  switch (reason) {
    case "not_https":
      return `I did not fill a saved login because ${host} is not served over a secure https connection. Open the site over https first.`;
    case "origin_mismatch":
      return `I did not fill that saved login: the login you named is registered for a different site than ${host}, the page you are actually on.`;
    case "ambiguous":
      return `There is more than one saved login for ${host}. Tell me which one to use (by its id from credentials.list) and I will fill it.`;
    case "no_match":
    default:
      return `I have no saved login registered for ${host}, so I did not fill anything. A login is only ever filled on the exact site it was saved for.`;
  }
}

/**
 * `browse_fill_credentials` - fill a saved login into the page's login fields WITHOUT the secret ever
 * passing through the model. The model names WHERE to type (the username/password fields, by role+name
 * from the page outline it legitimately sees) and optionally WHICH stored login (by id/domain), but it
 * never supplies or receives the secret. The daemon:
 *   - reads the LIVE page origin from the browser (CDP-authoritative), never a model claim;
 *   - resolves the one stored credential whose registered domain matches that origin by exact-or-
 *     subdomain over https (a lookalike/parent/different-TLD/http origin is a hard refusal);
 *   - types the username and the at-rest secret server-side, marking the secret entry sensitive so it
 *     is the AUTHORIZED path through the sensitive-field gate; and
 *   - returns ONLY a redacted receipt (secret: "[hidden]").
 *
 * `caution` like the other browser write verbs (it may be session-preapproved under full access), but a
 * domain mismatch refuses in this tool's own body BEFORE any typing, so it refuses at every access level.
 */
export const browseFillCredentials = defineTool({
  name: "browse_fill_credentials",
  description:
    "Fill one of the user's saved logins into the login form on the page the browser currently has open, " +
    "without ever seeing or handling the secret yourself. Give the username and password field targets by " +
    "their accessibility role and name from the latest browse_read outline; optionally name which saved " +
    "login by id or domain. The daemon checks the page's real address itself and only fills a login saved " +
    "for that exact site over https - it refuses a look-alike or mismatched site. You never supply or " +
    "receive the secret; the result only confirms the fill. Requires confirmation like other browser " +
    "writes. Pass pageState exactly from the latest browser read/extract output.",
  risk: "caution",
  schema: z.object({
    usernameField: fieldTarget,
    passwordField: fieldTarget,
    domain: z.string().min(1).optional().describe("Optional: which saved login by registered domain. It can only narrow the match; the page's real origin always decides."),
    id: z.string().min(1).optional().describe("Optional: which saved login by id (from credentials.list) when several match the site."),
    pageState: pageStateField,
  }),
  async run(args, ctx: ToolContext): Promise<ToolResult> {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    if (ctx.resolveCredential === undefined) {
      return { ok: false, content: "The credential vault isn't available, so I can't fill a saved login." };
    }
    // Validate against the EXACT page state the model perceived; this also yields the live page view.
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;

    // The origin is browser-authoritative (CDP location.href via the snapshot), NEVER a model argument.
    const originUrl = fresh.view.url;
    const host = hostOf(originUrl);
    const resolved = await ctx.resolveCredential({
      originUrl,
      ...(args.id !== undefined ? { id: args.id } : {}),
      ...(args.domain !== undefined ? { domain: args.domain } : {}),
    });
    if (!resolved.ok) {
      // A mismatch is a hard refusal here, before any typing - independent of the access level / approval.
      return { ok: false, content: refusalFor(resolved.reason, host), data: { filled: false, reason: resolved.reason } };
    }

    // The secret may only be typed into a real masked password input, verified against the page's actual
    // field types. A model that named a visible field as the password target is refused before any typing,
    // so the secret can never be rendered as plaintext and read back via a screenshot.
    if (!(await passwordTargetIsMasked(ctx.browser, args.passwordField))) {
      return {
        ok: false,
        content: "I did not fill the saved login: the field named for the password is not a masked password field on this page.",
        data: { filled: false, reason: "password_field_not_masked" },
      };
    }

    // The secret entry is marked sensitive internally: this is the authorized path THROUGH the
    // sensitive-field gate (the stored credential on an exact domain IS the prior approval). Assert it,
    // so a future change that drops the flag fails closed instead of silently bypassing the gate.
    const secretEntry = { role: args.passwordField.role, name: args.passwordField.name, sensitive: true } as const;
    if (browserEntryNeedsSensitiveAck(secretEntry)) {
      return { ok: false, content: "I did not fill the saved login because the secret field is not marked acknowledged internally." };
    }

    // Type server-side via the existing CDP path: username first, then the secret. Replace any prefill.
    const afterUser = await ctx.browser.type(args.usernameField, resolved.username, { replace: true });
    if (isBlockedNavigation(afterUser)) return blockedNavigationResult("Filling the saved login");
    const afterSecret = await ctx.browser.type(args.passwordField, resolved.secret, { replace: true });
    if (isBlockedNavigation(afterSecret)) return blockedNavigationResult("Filling the saved login");

    // Stream a SANITIZED Stage frame: url/title + the intent only, no outline and no typed values, so the
    // Work Stage shows that a login was filled without ever carrying the secret (or the username's value).
    ctx.onStage?.(
      toStageFrame(
        { url: afterSecret.url, title: afterSecret.title, snapshot: "" },
        { verb: "type", intent: `Filling saved login for ${resolved.domain}` },
      ),
    );

    // The ONLY model-visible output: a redacted receipt. The secret appears nowhere (this is what the
    // driver writes to the session JSONL, the activity feed, and the model's next context).
    return {
      ok: true,
      content: `Filled the saved login for ${resolved.domain} (username shown, password hidden). Now on ${afterSecret.url}`,
      data: {
        ok: true,
        filled: `saved login for ${resolved.domain}`,
        domain: resolved.domain,
        username: resolved.username,
        secret: "[hidden]",
        url: afterSecret.url,
      },
    };
  },
});
