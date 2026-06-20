import { z } from "zod";

import { defineTool } from "../tools/define";
import type { RegisteredTool } from "../tools/types";
import { webHost, normalizeUrl } from "./allowlist";
import {
  browseBlockedRequests,
  browseExtract,
  browseFindText,
  browseGetText,
  browseScreenshot,
  browseSwitchTab,
  browseTabs,
  browseWaitFor,
} from "./perception-tools";
import type { PageView } from "./session";
import {
  browserEntryNeedsSensitiveAck,
  browserSensitiveRefusal,
  shouldRedactBrowserEntry,
  type BrowserTextEntry,
} from "./sensitive";
import { browserTrustData, emitStage, formatPage } from "./tool-format";
import { pageStateField, requireFreshPageState } from "./fresh-state";
import { browseSelect } from "./select-tool";
import { browseHover } from "./hover-tool";
import { browseUploadFile } from "./upload-tool";
import { browseDownloadFile } from "./download-tool";
import { browseExecute } from "./execute-tool";
import { browseFillCredentials } from "./credential-fill";
import { blockedNavigationResult, isBlockedNavigation } from "./blocked-navigation";

export { browseFillCredentials } from "./credential-fill";
export { browseSelect } from "./select-tool";
export { browseHover } from "./hover-tool";
export { browseUploadFile } from "./upload-tool";
export { browseDownloadFile } from "./download-tool";
export { browseExecute } from "./execute-tool";

const sensitiveField = z
  .boolean()
  .optional()
  .describe(
    "Set true only after the user explicitly approved entering a password, code, payment, identity, API key, or other private secret.",
  );

/**
 * `browse_read` - the read verb: open a page in the agent's own browser and read it.
 * `safe` (no clicks, no typing). The site must be on the allowlist, enforced here in
 * deterministic code *before* navigation - so a prompt-injected model can't reach an
 * off-allowlist site.
 */
export const browseRead = defineTool({
  name: "browse_read",
  description:
    "Open a web page in your browser and read it. Returns the page title, an accessibility " +
    "outline of its headings, links, buttons, and fields, and its visible text. Read-only. " +
    "The page's site must be on the allowed-sites list.",
  risk: "safe",
  schema: z.object({ url: z.string().min(1), timeoutMs: z.number().int().min(1_000).max(30_000).optional().describe("Maximum time to wait for the page load event before snapshotting anyway.") }),
  async run(args, ctx) {
    const browser = ctx.browser;
    if (browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const url = normalizeUrl(args.url);
    const host = webHost(url);
    if (host === null) return { ok: false, content: `That doesn't look like a web address I can open: ${args.url}` };
    if (!browser.allows(url)) {
      // Off the allowlist: ask the user instead of dead-ending. On a yes the host is granted for
      // the rest of the session; the default-deny wall stays for everything else.
      const granted = ctx.confirmSiteAccess ? await ctx.confirmSiteAccess(host) : false;
      if (!granted) return { ok: false, content: `You chose not to open ${host}, so I stopped there.` };
      browser.allow(host);
    }
    const view = await browser.read(url, args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : undefined);
    emitStage(ctx, view, { verb: "read", intent: `Reading ${host}` });
    return {
      ok: true,
      content: formatPage(view),
      data: { url: view.url, title: view.title, pageState: view.state, loadTimedOut: view.loadTimedOut === true, ...browserTrustData(view) },
    };
  },
});

/**
 * `browse_click` - click an element on the current page, found by accessibility role +
 * name from the latest outline. `caution`: it changes page state, so it runs only after
 * the user confirms. Returns the resulting page so the model can verify the effect.
 */
export const browseClick = defineTool({
  name: "browse_click",
  description:
    "Click an element on the page the browser currently has open, identified by its accessibility role and " +
    "name from the latest browse_read outline (for example role 'button', name 'Sign in'). Returns the page " +
    "after the click. Requires the user's confirmation - say what you intend to click first. Pass pageState " +
    "exactly from the latest browser read/extract output; read again if the page state changed.",
  risk: "caution",
  schema: z.object({ role: z.string().min(1), name: z.string().min(1), pageState: pageStateField }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    const view = await ctx.browser.click({ role: args.role, name: args.name });
    if (view.url.startsWith("chrome-error")) {
      return {
        ok: false,
        content:
          `Clicked ${args.role} "${args.name}", but it tried to navigate to a site that is not on the ` +
          `allowed-sites list, so the navigation was blocked. Use browse_read on an allowed site to continue.`,
      };
    }
    emitStage(ctx, view, {
      verb: "click",
      intent: `Clicking "${args.name}"`,
      target: { role: args.role, name: args.name },
    });
    return {
      ok: true,
      content: `Clicked ${args.role} "${args.name}". Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url, pageState: view.state, ...browserTrustData(view) },
    };
  },
});

/**
 * `browse_type` - type text into a field on the current page, found by role + name.
 * Also `caution` (it enters data) - runs only after confirmation.
 */
export const browseType = defineTool({
  name: "browse_type",
  description:
    "Type text into a field on the page the browser currently has open, identified by its accessibility role " +
    "and name (for example role 'textbox', name 'Search'). By default it appends; set replace true when " +
    "changing a prefilled field or reusing a search box. Returns the page afterward. Requires confirmation. " +
    "Pass pageState exactly from the latest browser read/extract output; read again if the page state changed.",
  risk: "caution",
  schema: z.object({
    role: z.string().min(1),
    name: z.string().min(1),
    text: z.string(),
    pageState: pageStateField,
    replace: z.boolean().optional().describe("Select existing field contents first, then type the new text."),
    sensitive: sensitiveField,
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    if (browserEntryNeedsSensitiveAck(args)) return sensitiveRefusal(args, "type into this browser field");
    const replace = args.replace === true;
    const view = await ctx.browser.type({ role: args.role, name: args.name }, args.text, { replace });
    if (isBlockedNavigation(view)) return blockedNavigationResult(`${replace ? "Replaced text in" : "Typed into"} ${args.role} "${args.name}"`);
    emitStage(ctx, view, {
      verb: "type",
      intent: `${replace ? "Replacing text in" : "Typing into"} "${args.name}"`,
      target: { role: args.role, name: args.name },
    });
    return {
      ok: true,
      content: `${replace ? "Replaced text in" : "Typed into"} ${args.role} "${args.name}". Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url, pageState: view.state, replace, sensitive: shouldRedactBrowserEntry(args), ...browserTrustData(view) },
    };
  },
});

const formFieldSchema = z.object({
  role: z.string().min(1),
  name: z.string().min(1),
  text: z.string(),
  replace: z.boolean().optional().describe("Select existing field contents first, then type the new text. Defaults to true."),
  sensitive: sensitiveField,
});

function sensitiveRefusal(entry: BrowserTextEntry, action: string) {
  return {
    ok: false as const,
    content: browserSensitiveRefusal(entry, action),
    data: { sensitiveRequired: true, role: entry.role ?? "", name: entry.name ?? "" },
  };
}

function firstUnacknowledgedSensitiveEntry(entries: readonly BrowserTextEntry[]): BrowserTextEntry | undefined {
  return entries.find(browserEntryNeedsSensitiveAck);
}

/**
 * `browse_fill_form` - fill several fields on the current page as one confirmed action.
 * Unlike repeated `browse_type` calls, it checks the page state once and then carries the
 * full form intent through as one audited action.
 */
export const browseFillForm = defineTool({
  name: "browse_fill_form",
  description:
    "Fill multiple fields on the page the browser currently has open, identified by accessibility role " +
    "and name from the latest outline. Each field replaces existing text by default; set replace false " +
    "for a field only when you intentionally want to append. Returns the page afterward. Requires " +
    "confirmation. Pass pageState exactly from the latest browser read/extract output; read again if " +
    "the page state changed.",
  risk: "caution",
  schema: z.object({
    fields: z.array(formFieldSchema).min(1).max(12),
    pageState: pageStateField,
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    const blocked = firstUnacknowledgedSensitiveEntry(args.fields);
    if (blocked !== undefined) return sensitiveRefusal(blocked, "fill this browser form");

    let view: PageView | undefined;
    for (const field of args.fields) {
      const replace = field.replace !== false;
      view = await ctx.browser.type({ role: field.role, name: field.name }, field.text, { replace });
      if (isBlockedNavigation(view)) return blockedNavigationResult(`Filled ${args.fields.length} browser form ${args.fields.length === 1 ? "field" : "fields"}`);
    }

    if (view === undefined) return { ok: false, content: "No fields were provided." };
    if (isBlockedNavigation(view)) return blockedNavigationResult(`Filled ${args.fields.length} browser form ${args.fields.length === 1 ? "field" : "fields"}`);
    const names = args.fields.map((field) => `${field.role} "${field.name}"`);
    emitStage(ctx, view, {
      verb: "type",
      intent: `Filling ${args.fields.length} form ${args.fields.length === 1 ? "field" : "fields"}`,
    });
    return {
      ok: true,
      content: `Filled ${args.fields.length} form ${args.fields.length === 1 ? "field" : "fields"}: ${names.join(", ")}. Now on ${view.url}\n\n${formatPage(view)}`,
      data: {
        url: view.url,
        pageState: view.state,
        fields: args.fields.map((field) => ({ role: field.role, name: field.name, replace: field.replace !== false, sensitive: shouldRedactBrowserEntry(field) })),
        ...browserTrustData(view),
      },
    };
  },
});

/**
 * `browse_press` - press a single key on the current page. The everyday use is Enter to
 * submit a search or form after `browse_type` (many forms have no clickable button). Also
 * `caution` (it can submit/navigate) - runs only after confirmation.
 */
export const browsePress = defineTool({
  name: "browse_press",
  description:
    "Press a single key on the page the browser currently has open - most often Enter to submit a search " +
    "or form after browse_type. Supported keys: Enter, Tab, Escape, Backspace, ArrowDown, ArrowUp. Returns " +
    "the page afterward. Requires confirmation. Pass pageState exactly from the latest browser read/extract " +
    "output; read again if the page state changed.",
  risk: "caution",
  schema: z.object({ key: z.string().min(1), pageState: pageStateField }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const fresh = await requireFreshPageState(ctx, args.pageState);
    if (!fresh.ok) return fresh;
    const view = await ctx.browser.press(args.key);
    if (view.url.startsWith("chrome-error")) {
      return {
        ok: false,
        content:
          `Pressed ${args.key}, but it tried to navigate to a site that is not on the allowed-sites ` +
          `list, so the navigation was blocked. Use browse_read on an allowed site to continue.`,
      };
    }
    emitStage(ctx, view, { verb: "press", intent: `Pressing ${args.key}` });
    return {
      ok: true,
      content: `Pressed ${args.key}. Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url, pageState: view.state, ...browserTrustData(view) },
    };
  },
});

/**
 * `browse_scroll` - scroll the current page to reveal or load more content (infinite feeds,
 * lazy images). `safe`: it changes only what's visible/loaded, not any state, so no confirmation.
 */
export const browseScroll = defineTool({
  name: "browse_scroll",
  description:
    "Scroll the page the browser currently has open to reveal or load more content (for example an " +
    "infinite-scroll feed). Direction is 'down' (default) or 'up'. Read-only; returns the page afterward.",
  risk: "safe",
  schema: z.object({ direction: z.enum(["up", "down"]).optional() }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const direction = args.direction ?? "down";
    const view = await ctx.browser.scroll(direction);
    emitStage(ctx, view, { verb: "scroll", intent: `Scrolling ${direction}` });
    return { ok: true, content: `Scrolled ${direction}.\n\n${formatPage(view)}`, data: { url: view.url, pageState: view.state, ...browserTrustData(view) } };
  },
});

/**
 * `browse_back` - go back to the previous page (undo the last navigation). `safe`: it's the
 * browser's own back button, the natural undo for a wrong turn while browsing.
 */
export const browseBack = defineTool({
  name: "browse_back",
  description: "Go back to the previous page in the browser (undo the last navigation). Returns the page afterward.",
  risk: "safe",
  schema: z.object({}),
  async run(_args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const view = await ctx.browser.back();
    if (view.url.startsWith("chrome-error")) {
      return {
        ok: false,
        content:
          "Went back, but the previous page is not on the allowed-sites list, so it was blocked. " +
          "Use browse_read on an allowed site to continue.",
      };
    }
    emitStage(ctx, view, { verb: "back", intent: "Going back" });
    return { ok: true, content: `Went back. Now on ${view.url}\n\n${formatPage(view)}`, data: { url: view.url, pageState: view.state, ...browserTrustData(view) } };
  },
});

/** `browse_undo` is browser-level undo only; it cannot reverse server-side submissions. */
export const browseUndo = defineTool({
  name: "browse_undo",
  description:
    "Return to the page URL from before the last click, type, select, upload, download, or key press. " +
    "May clear unsubmitted form state or undo wrong navigation, but cannot delete server-side submissions or website records.",
  risk: "safe",
  schema: z.object({}),
  async run(_args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const view = await ctx.browser.undo();
    if (view.url.startsWith("chrome-error")) {
      return {
        ok: false,
        content:
          "Tried to return to the previous page, but it is not on the allowed-sites list, so it was " +
          "blocked. Use browse_read on an allowed site to continue.",
      };
    }
    emitStage(ctx, view, { verb: "undo", intent: "Undoing the last action" });
    const content = `Returned the browser to the page from before the last action. Now on ${view.url}\nNote: this only restores browser page state; it does not delete or reverse server-side changes.\n\n${formatPage(view)}`;
    const data = { url: view.url, pageState: view.state, undoScope: "browser_page_state", serverSideEffectsReversed: false, ...browserTrustData(view) };
    return { ok: true, content, data };
  },
});

/** The browser toolset: read/scroll/back/undo (safe) + click/type/press (caution, behind the consent gate). */
export function browserTools(): readonly RegisteredTool[] {
  return [
    browseRead,
    browseGetText,
    browseFindText,
    browseWaitFor,
    browseExtract,
    browseTabs,
    browseSwitchTab,
    browseBlockedRequests,
    browseScreenshot,
    browseHover,
    browseClick,
    browseType,
    browseSelect,
    browseUploadFile,
    browseDownloadFile,
    browseFillForm,
    browseFillCredentials,
    browseExecute,
    browsePress,
    browseScroll,
    browseBack,
    browseUndo,
  ];
}
