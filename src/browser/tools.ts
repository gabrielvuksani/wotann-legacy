import { z } from "zod";

import { defineTool } from "../tools/define";
import type { RegisteredTool, ToolContext } from "../tools/types";
import { webHost, normalizeUrl } from "./allowlist";
import type { PageView } from "./session";
import { toStageFrame, type StageAction } from "./stage";

const MAX_TEXT = 8000;

/** Format a page view (title + accessibility outline + visible text) for the model. */
function formatPage(view: PageView): string {
  const text = view.text.length > MAX_TEXT ? `${view.text.slice(0, MAX_TEXT)}\n...[truncated]` : view.text;
  return (
    `# ${view.title || view.url}\n\n` +
    `## Page outline\n${view.snapshot || "(no accessible elements)"}\n\n` +
    `## Visible text\n${text}`
  );
}

/**
 * Stream a Stage frame for this browse action, when a client is watching. Telemetry only - the
 * driver routes it to the `stage` event (never persisted). The frame is a projection over the same
 * accessibility outline the model reads, so it costs nothing extra.
 */
function emitStage(ctx: ToolContext, view: PageView, action: StageAction): void {
  ctx.onStage?.(toStageFrame(view, action));
}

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
  schema: z.object({ url: z.string().min(1) }),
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
    const view = await browser.read(url);
    emitStage(ctx, view, { verb: "read", intent: `Reading ${host}` });
    return { ok: true, content: formatPage(view), data: { url: view.url, title: view.title } };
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
    "after the click. Requires the user's confirmation - say what you intend to click first.",
  risk: "caution",
  schema: z.object({ role: z.string().min(1), name: z.string().min(1) }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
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
      data: { url: view.url },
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
    "and name (for example role 'textbox', name 'Search'). Returns the page afterward. Requires confirmation.",
  risk: "caution",
  schema: z.object({ role: z.string().min(1), name: z.string().min(1), text: z.string() }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const view = await ctx.browser.type({ role: args.role, name: args.name }, args.text);
    emitStage(ctx, view, {
      verb: "type",
      intent: `Typing into "${args.name}"`,
      target: { role: args.role, name: args.name },
    });
    return {
      ok: true,
      content: `Typed into ${args.role} "${args.name}". Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url },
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
    "the page afterward. Requires confirmation.",
  risk: "caution",
  schema: z.object({ key: z.string().min(1) }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const view = await ctx.browser.press(args.key);
    emitStage(ctx, view, { verb: "press", intent: `Pressing ${args.key}` });
    return {
      ok: true,
      content: `Pressed ${args.key}. Now on ${view.url}\n\n${formatPage(view)}`,
      data: { url: view.url },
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
    return { ok: true, content: `Scrolled ${direction}.\n\n${formatPage(view)}`, data: { url: view.url } };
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
    emitStage(ctx, view, { verb: "back", intent: "Going back" });
    return { ok: true, content: `Went back. Now on ${view.url}\n\n${formatPage(view)}`, data: { url: view.url } };
  },
});

/**
 * `browse_undo` - undo the last click/type/press by returning to the page as it was just
 * before it (re-navigates: clears an unsubmitted field, returns from a submitted form). `safe`
 * - it reverts rather than changes. Repeatable: each undo walks back one more action.
 */
export const browseUndo = defineTool({
  name: "browse_undo",
  description:
    "Undo your last browser action (click, type, or key press) by returning to the page as it was just " +
    "before it. Repeatable - each call undoes one more action. Returns the page afterward.",
  risk: "safe",
  schema: z.object({}),
  async run(_args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const view = await ctx.browser.undo();
    emitStage(ctx, view, { verb: "undo", intent: "Undoing the last action" });
    return { ok: true, content: `Undid the last action. Now on ${view.url}\n\n${formatPage(view)}`, data: { url: view.url } };
  },
});

/** The browser toolset: read/scroll/back/undo (safe) + click/type/press (caution, behind the consent gate). */
export function browserTools(): readonly RegisteredTool[] {
  return [browseRead, browseClick, browseType, browsePress, browseScroll, browseBack, browseUndo];
}
