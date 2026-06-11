import { z } from "zod";

import type { Json } from "../shared/json";
import { defineTool } from "../tools/define";
import { browserTrustData, emitStage, formatBrowserTrustBoundary, formatPage } from "./tool-format";
import type { BlockedRequest } from "./session";
import type { ElementTarget } from "./session-types";

interface BlockedHostSummary {
  readonly host: string;
  readonly count: number;
  readonly urlCount: number;
  readonly schemes: readonly string[];
  readonly reasons: readonly string[];
  readonly latestUrl: string;
  readonly latestSeenAt: string;
}

function formatItems(items: readonly Record<string, string>[]): string {
  if (items.length === 0) return "(none found)";
  return items
    .map((item, index) => {
      const parts = Object.entries(item)
        .filter(([key]) => !key.startsWith("_"))
        .filter(([, value]) => value.length > 0)
        .map(([key, value]) => `${key}: ${value}`);
      return `${index + 1}. ${parts.join(" | ")}`;
    })
    .join("\n");
}

function formatTarget(target: ElementTarget): string {
  const clipped = target.name.length > 80 ? `${target.name.slice(0, 77)}...` : target.name;
  return `${target.role} "${clipped}"`;
}

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

type ExtractedFieldTarget = {
  readonly role: string;
  readonly name: string;
  readonly type: string;
  readonly options?: string;
  readonly sensitive?: boolean;
};

function parseFormFields(item: Record<string, string>): readonly ExtractedFieldTarget[] {
  const raw = clean(item["_fieldsJson"]);
  if (raw.length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry): ExtractedFieldTarget[] => {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return [];
      const record = entry as Record<string, unknown>;
      const role = typeof record["role"] === "string" ? clean(record["role"]) : "";
      const name = typeof record["name"] === "string" ? clean(record["name"]) : "";
      const type = typeof record["type"] === "string" ? clean(record["type"]).toLowerCase() : "";
      const options = typeof record["options"] === "string" ? clean(record["options"]) : "";
      const sensitive = record["sensitive"] === true || record["sensitive"] === "true";
      if (role.length === 0 || name.length === 0) return [];
      return [{ role, name, type, ...(options.length > 0 ? { options } : {}), ...(sensitive ? { sensitive: true } : {}) }];
    });
  } catch {
    return [];
  }
}

function extractedAction(kind: string, item: Record<string, string>, pageState: string): Json | undefined {
  const name = clean(item["text"] ?? item["label"] ?? item["name"]);
  if (name.length === 0) return undefined;

  if (kind === "links") return { tool: "browse_click", arguments: { role: "link", name, pageState } };
  if (kind === "buttons") {
    const role = clean(item["role"]) || "button";
    return { tool: "browse_click", arguments: { role, name, pageState } };
  }
  if (kind !== "fields") return undefined;

  const tag = clean(item["tag"]).toLowerCase();
  const type = clean(item["type"]).toLowerCase();
  const options = clean(item["options"]);
  if (type === "checkbox" || type === "radio") {
    return { tool: "browse_click", arguments: { role: type, name, pageState } };
  }
  if (type === "file") {
    return { tool: "browse_upload_file", arguments: { role: "button", name, pageState }, missing: ["paths"] };
  }
  if (tag === "select" || type === "select" || options.length > 0) {
    return {
      tool: "browse_select",
      arguments: { role: "combobox", name, pageState },
      missing: ["option"],
      ...(options.length > 0 ? { options } : {}),
    };
  }
  return { tool: "browse_type", arguments: { role: "textbox", name, pageState, replace: true }, missing: ["text"] };
}

function extractedFormAction(item: Record<string, string>, pageState: string): Json | undefined {
  const fillable = parseFormFields(item)
    .filter((field) => field.role === "textbox")
    .slice(0, 12);
  if (fillable.length === 0) return undefined;
  return {
    tool: "browse_fill_form",
    arguments: {
      pageState,
      fields: fillable.map((field) => ({
        role: field.role,
        name: field.name,
        replace: true,
        ...(field.sensitive === true ? { sensitive: true } : {}),
      })),
    },
    missing: ["fields[].text"],
    fields: fillable.map((field) => field.name).join(" / "),
  };
}

function extractedFormFieldAction(field: ExtractedFieldTarget, pageState: string): Json | undefined {
  if (field.role === "textbox") {
    return {
      tool: "browse_type",
      arguments: {
        role: field.role,
        name: field.name,
        pageState,
        replace: true,
        ...(field.sensitive === true ? { sensitive: true } : {}),
      },
      missing: ["text"],
    };
  }
  if (field.role === "combobox") {
    return {
      tool: "browse_select",
      arguments: { role: field.role, name: field.name, pageState },
      missing: ["option"],
      ...(field.options !== undefined ? { options: field.options } : {}),
    };
  }
  if (field.role === "button" && field.type === "file") {
    return { tool: "browse_upload_file", arguments: { role: field.role, name: field.name, pageState }, missing: ["paths"] };
  }
  if (field.role === "checkbox" || field.role === "radio") {
    return { tool: "browse_click", arguments: { role: field.role, name: field.name, pageState } };
  }
  return undefined;
}

function extractedFormFieldActions(item: Record<string, string>, pageState: string): readonly Json[] {
  return parseFormFields(item)
    .slice(0, 20)
    .map((field) => extractedFormFieldAction(field, pageState))
    .filter((action): action is Json => action !== undefined);
}

function extractedItemJson(kind: string, item: Record<string, string>, pageState: string): Json {
  const action = kind === "forms" ? extractedFormAction(item, pageState) : extractedAction(kind, item, pageState);
  const actions = kind === "forms" ? extractedFormFieldActions(item, pageState) : [];
  return { ...item, ...(action !== undefined ? { suggestedAction: action } : {}), ...(actions.length > 0 ? { suggestedActions: actions } : {}) };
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
      content:
        `# ${view.title || view.url}\n\n` +
        `Page state: ${view.state}\n\n` +
        `${formatBrowserTrustBoundary({ snapshot: "", text })}\n\n` +
        `## Visible text\n${text}`,
      data: { url: view.url, title: view.title, pageState: view.state, ...browserTrustData({ snapshot: "", text }) },
    };
  },
});

export const browseFindText = defineTool({
  name: "browse_find_text",
  description:
    "Find visible text on the currently open browser page, returning bounded snippets and the current " +
    "page state. Optionally scroll to one match by 1-based number so a long page is positioned around it. Read-only.",
  risk: "safe",
  schema: z.object({
    query: z.string().min(1).max(200),
    limit: z.number().int().min(1).max(50).optional(),
    contextChars: z.number().int().min(20).max(240).optional(),
    scrollTo: z.number().int().min(1).max(50).optional().describe("1-based match number to scroll/select on the page."),
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const result = await ctx.browser.findText(args.query, args);
    const { view, matches } = result;
    emitStage(ctx, view, { verb: "find", intent: `Finding "${args.query}" on the page` });
    const lines = matches.map((match, index) => {
      const target = match.target !== undefined ? ` (action target: ${formatTarget(match.target)})` : "";
      return `${index + 1}. ${match.excerpt}${target}`;
    });
    const found = matches.length > 0;
    const prefix = found
      ? `Found ${matches.length} visible ${matches.length === 1 ? "match" : "matches"} for "${args.query}".`
      : `No visible text matching "${args.query}" was found on this page.`;
    const scrolled = result.scrolledTo !== undefined ? ` Scrolled to match ${result.scrolledTo}.` : "";
    const matchData: Json = matches.map((match, index): Json => ({
      number: index + 1,
      index: match.index,
      excerpt: match.excerpt,
      ...(match.target !== undefined ? { target: { role: match.target.role, name: match.target.name } } : {}),
    }));
    return {
      ok: true,
      content:
        `${prefix}${scrolled}\n\n` +
        `Page state: ${view.state}\n\n` +
        `${formatBrowserTrustBoundary(view)}` +
        (lines.length > 0 ? `\n\n${lines.join("\n")}` : ""),
      data: {
        url: view.url,
        title: view.title,
        pageState: view.state,
        query: args.query,
        matchCount: matches.length,
        matches: matchData,
        ...(result.scrolledTo !== undefined ? { scrolledTo: result.scrolledTo } : {}),
        ...browserTrustData(view),
      },
    };
  },
});

export const browseWaitFor = defineTool({
  name: "browse_wait_for",
  description:
    "Wait for text, a URL substring, or an accessible element to appear or disappear on the current browser page, then return the page. " +
    "Use it after an action that loads content asynchronously. Read-only.",
  risk: "safe",
  schema: z.object({
    text: z.string().min(1).optional(),
    urlIncludes: z.string().min(1).optional().describe("Substring that should appear in the current page URL."),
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
      intent: args.text ? `Waiting for "${args.text}"${suffix}` : args.urlIncludes ? `Waiting for URL "${args.urlIncludes}"${suffix}` : `Waiting for "${args.name}"${suffix}`,
      ...(args.name ? { target: { role: args.role ?? "", name: args.name } } : {}),
    });
    const content = args.absent === true ? "No longer found what I was waiting for." : "Found what I was waiting for.";
    return {
      ok: true,
      content: `${content}\n\n${formatPage(view)}`,
      data: { url: view.url, title: view.title, pageState: view.state, waitedFor: args.text ?? args.urlIncludes ?? args.name ?? "", ...browserTrustData(view) },
    };
  },
});

export const browseExtract = defineTool({
  name: "browse_extract",
  description:
    "Extract a deterministic list of links, headings, buttons, fields, forms, tables, or lists from the current " +
    "browser page. Read-only and useful before deciding what to click, type, compare, or summarize.",
  risk: "safe",
  schema: z.object({
    kind: z.enum(["links", "headings", "buttons", "fields", "forms", "tables", "lists"]),
    limit: z.number().int().min(1).max(100).optional(),
  }),
  async run(args, ctx) {
    if (ctx.browser === undefined) return { ok: false, content: "The browser isn't available right now." };
    const result = await ctx.browser.extract(args.kind, args.limit ?? 30);
    const view = await ctx.browser.currentPage();
    const items = result.items.map((item) => extractedItemJson(result.kind, item, view.state));
    const hasSuggestedActions = items.some((item) => {
      if (typeof item !== "object" || item === null || Array.isArray(item)) return false;
      return "suggestedAction" in item || "suggestedActions" in item;
    });
    const data: Json = { kind: result.kind, items, pageState: view.state, ...browserTrustData(view) };
    return {
      ok: true,
      content:
        `${args.kind} on the current page:\n` +
        `${formatBrowserTrustBoundary(view)}\n\n` +
        `${formatItems(result.items)}` +
        (hasSuggestedActions ? "\n\nActionable items include exact suggested action arguments in data.items[].suggestedAction and, for complex forms, data.items[].suggestedActions." : "") +
        `\n\nPage state: ${view.state}`,
      data,
    };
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
        ...(shot.previewImageUrl !== undefined
          ? {
              previewImageUrl: shot.previewImageUrl,
              previewWidth: shot.previewWidth ?? shot.width,
              previewHeight: shot.previewHeight ?? shot.height,
              previewBytes: shot.previewBytes ?? 0,
            }
          : {}),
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
    return { ok: true, content: `Switched to tab ${args.index}.\n\n${formatPage(view)}`, data: { url: view.url, title: view.title, pageState: view.state, ...browserTrustData(view) } };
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
    const hosts = summarizeBlockedHosts(blocked);
    const blockedData: Json[] = blocked.map((b): Json => ({
      host: b.host,
      url: b.url,
      count: b.count,
      scheme: b.scheme ?? "",
      reason: b.reason ?? "",
      lastSeenAt: b.lastSeenAt ?? "",
    }));
    const hostData: Json[] = hosts.map((h): Json => ({
      host: h.host,
      count: h.count,
      urlCount: h.urlCount,
      schemes: h.schemes,
      reasons: h.reasons,
      latestUrl: h.latestUrl,
      latestSeenAt: h.latestSeenAt,
    }));
    const data: Json = {
      blocked: blockedData,
      hosts: hostData,
    };
    if (blocked.length === 0) return { ok: true, content: "No off-allowlist browser requests have been blocked recently.", data };
    const lines = hosts.map((h) => {
      const reason = h.reasons.length > 0 ? `, ${h.reasons.join(", ")}` : "";
      return `- ${h.host}: ${h.count} blocked request${h.count === 1 ? "" : "s"} across ${h.urlCount} URL${h.urlCount === 1 ? "" : "s"}${reason}; latest ${h.latestUrl}`;
    });
    return { ok: true, content: `Blocked browser requests by site:\n${lines.join("\n")}`, data };
  },
});

function summarizeBlockedHosts(blocked: readonly BlockedRequest[]): BlockedHostSummary[] {
  const byHost = new Map<string, {
    count: number;
    urls: Set<string>;
    schemes: Set<string>;
    reasons: Set<string>;
    latestUrl: string;
    latestSeenAt: string;
  }>();
  for (const item of blocked) {
    const existing = byHost.get(item.host) ?? {
      count: 0,
      urls: new Set<string>(),
      schemes: new Set<string>(),
      reasons: new Set<string>(),
      latestUrl: item.url,
      latestSeenAt: item.lastSeenAt ?? "",
    };
    existing.count += item.count;
    existing.urls.add(item.url);
    if (item.scheme !== undefined) existing.schemes.add(item.scheme);
    if (item.reason !== undefined) existing.reasons.add(reasonLabel(item.reason));
    if ((item.lastSeenAt ?? "") >= existing.latestSeenAt) {
      existing.latestSeenAt = item.lastSeenAt ?? "";
      existing.latestUrl = item.url;
    }
    byHost.set(item.host, existing);
  }
  return [...byHost.entries()]
    .map(([host, summary]) => ({
      host,
      count: summary.count,
      urlCount: summary.urls.size,
      schemes: [...summary.schemes].sort(),
      reasons: [...summary.reasons].sort(),
      latestUrl: summary.latestUrl,
      latestSeenAt: summary.latestSeenAt,
    }))
    .sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
}

function reasonLabel(reason: NonNullable<BlockedRequest["reason"]>): string {
  switch (reason) {
    case "internal_target": return "internal/private target";
    case "internal_dns": return "allowlisted host resolved internally";
    case "unsupported_scheme": return "unsupported scheme";
    case "invalid_url": return "invalid URL";
    default: return "off allowlist";
  }
}
