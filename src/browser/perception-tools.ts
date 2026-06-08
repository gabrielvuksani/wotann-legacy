import { z } from "zod";

import type { Json } from "../shared/json";
import { defineTool } from "../tools/define";
import { emitStage, formatPage } from "./tool-format";

function formatItems(items: readonly Record<string, string>[]): string {
  if (items.length === 0) return "(none found)";
  return items
    .map((item, index) => {
      const parts = Object.entries(item)
        .filter(([, value]) => value.length > 0)
        .map(([key, value]) => `${key}: ${value}`);
      return `${index + 1}. ${parts.join(" | ")}`;
    })
    .join("\n");
}

export const browseGetText = defineTool({
  name: "browse_get_text",
  description:
    "Read just the visible text from the currently open browser page, without navigating. Use this when " +
    "the outline is too noisy and you need the page copy. Read-only.",
  risk: "safe",
  schema: z.object({ maxChars: z.number().int().min(1).max(20_000).optional() }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const view = await ctx.browser.currentPage();
    const max = args.maxChars ?? 12_000;
    const text = view.text.length > max ? `${view.text.slice(0, max)}\n...[truncated]` : view.text;
    emitStage(ctx, view, { verb: "read-text", intent: "Reading the page text" });
    return {
      ok: true,
      content: `# ${view.title || view.url}\n\nPage state: ${view.state}\n\n${text}`,
      data: { url: view.url, title: view.title, pageState: view.state },
    };
  },
});

export const browseWaitFor = defineTool({
  name: "browse_wait_for",
  description:
    "Wait for text or an accessible element to appear or disappear on the current browser page, then return the page. " +
    "Use it after an action that loads content asynchronously. Read-only.",
  risk: "safe",
  schema: z.object({
    text: z.string().min(1).optional(),
    role: z.string().optional(),
    name: z.string().min(1).optional(),
    absent: z.boolean().optional().describe("Wait for the text or element to disappear instead of appear."),
    timeoutMs: z.number().int().min(250).max(30_000).optional(),
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const view = await ctx.browser.waitFor(args);
    const suffix = args.absent === true ? " to disappear" : "";
    emitStage(ctx, view, {
      verb: "wait",
      intent: args.text ? `Waiting for "${args.text}"${suffix}` : `Waiting for "${args.name}"${suffix}`,
      ...(args.name ? { target: { role: args.role ?? "", name: args.name } } : {}),
    });
    const content = args.absent === true ? "No longer found what I was waiting for." : "Found what I was waiting for.";
    return { ok: true, content: `${content}\n\n${formatPage(view)}`, data: { url: view.url, title: view.title, pageState: view.state } };
  },
});

export const browseExtract = defineTool({
  name: "browse_extract",
  description:
    "Extract a deterministic list of links, headings, buttons, fields, tables, or lists from the current " +
    "browser page. Read-only and useful before deciding what to click, type, compare, or summarize.",
  risk: "safe",
  schema: z.object({
    kind: z.enum(["links", "headings", "buttons", "fields", "tables", "lists"]),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const result = await ctx.browser.extract(args.kind, args.limit ?? 30);
    const view = await ctx.browser.currentPage();
    const data: Json = { kind: result.kind, items: result.items.map((item) => ({ ...item })), pageState: view.state };
    return { ok: true, content: `${args.kind} on the current page:\n${formatItems(result.items)}\n\nPage state: ${view.state}`, data };
  },
});

export const browseScreenshot = defineTool({
  name: "browse_screenshot",
  description:
    "Capture the current browser viewport as an image for visual fallback when the accessibility outline " +
    "or visible text is not enough. Optionally pass a CSS-pixel clip rectangle and scale 1-3 to zoom into " +
    "a region. Read-only. The screenshot is fed into the next model call as an image; only review metadata is stored.",
  risk: "safe",
  schema: z.object({
    clip: z
      .object({
        x: z.number().min(0),
        y: z.number().min(0),
        width: z.number().positive(),
        height: z.number().positive(),
      })
      .strict()
      .optional(),
    scale: z.number().min(1).max(3).optional(),
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const shot = await ctx.browser.screenshot(args);
    return {
      ok: true,
      content:
        `Captured ${shot.cropped === true ? "a browser page region" : "the current browser viewport"} (${shot.width}x${shot.height}). ` +
        `Use this image only as evidence for the current page. Page state: ${shot.pageState}`,
      images: [{ imageUrl: shot.imageUrl, detail: "high" }],
      data: {
        url: shot.url,
        title: shot.title,
        pageState: shot.pageState,
        width: shot.width,
        height: shot.height,
        cropped: shot.cropped === true,
        scale: shot.scale ?? 1,
      },
    };
  },
});

export const browseTabs = defineTool({
  name: "browse_tabs",
  description: "List the tabs open in the agent's browser profile. Read-only.",
  risk: "safe",
  schema: z.object({}),
  async run(_args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const tabs = await ctx.browser.tabs();
    const lines = tabs.map((t) => `${t.index}. ${t.active ? "[active] " : ""}${t.title || t.url} - ${t.url}`);
    const data: Json = { tabs: tabs.map((t) => ({ index: t.index, url: t.url, title: t.title, active: t.active })) };
    return { ok: true, content: lines.length > 0 ? lines.join("\n") : "No browser tabs are open.", data };
  },
});

export const browseSwitchTab = defineTool({
  name: "browse_switch_tab",
  description: "Switch the agent's browser to a tab from browse_tabs, by its 1-based index. Read-only.",
  risk: "safe",
  schema: z.object({ index: z.number().int().min(1) }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const view = await ctx.browser.switchToTab(args.index);
    emitStage(ctx, view, { verb: "switch-tab", intent: `Switching to tab ${args.index}` });
    return { ok: true, content: `Switched to tab ${args.index}.\n\n${formatPage(view)}`, data: { url: view.url, title: view.title, pageState: view.state } };
  },
});

export const browseBlockedRequests = defineTool({
  name: "browse_blocked_requests",
  description:
    "Show recent requests the browser blocked because they were off the allowed-sites list. Read-only; " +
    "use this to explain missing third-party content without widening access silently.",
  risk: "safe",
  schema: z.object({}),
  async run(_args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const blocked = ctx.browser.blockedRequests();
    const data: Json = { blocked: blocked.map((b) => ({ host: b.host, url: b.url, count: b.count })) };
    if (blocked.length === 0) return { ok: true, content: "No off-allowlist browser requests have been blocked recently.", data };
    const lines = blocked.map((b) => `- ${b.host}: ${b.url} (${b.count})`);
    return { ok: true, content: `Blocked off-allowlist requests:\n${lines.join("\n")}`, data };
  },
});
