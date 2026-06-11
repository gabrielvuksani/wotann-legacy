import { test, expect, describe, afterEach } from "bun:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch } from "../dispatch";
import type { RpcContext } from "../method";
import type { ToolInfo } from "./tools-list";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { createRegistry, defaultTools } from "../../tools/index";
import { makeAdminCase } from "../../tools/builtins/admin-case";
import { browserTools } from "../../browser";

// tools.list enumerates the agent's abilities for a paired client (the "what can Wotann do" surface).
// It reads the same registry the model uses, so the catalog is exactly what the agent can actually run.
// desktop_* availability flips with whether the computer-use sidecar is installed, like health does.

const RISKS = new Set(["safe", "caution"]);
const CATEGORIES = new Set(["files", "browser", "desktop", "memory", "system", "other"]);

describe("rpc/tools.list", () => {
  const original = process.env["AGENT_CU_BIN"];

  afterEach(() => {
    if (original === undefined) delete process.env["AGENT_CU_BIN"];
    else process.env["AGENT_CU_BIN"] = original;
  });

  function ctx(): RpcContext {
    return {
      services: {
        provider: scriptedProvider([]),
        registry: createRegistry([...defaultTools(), makeAdminCase, ...browserTools()]),
        sessionsDir: join(tmpdir(), "agentic-tools-list-sessions"),
        workspaceRoot: tmpdir(),
      },
      turns: createTurnHub(),
    };
  }

  async function list(): Promise<readonly ToolInfo[]> {
    const res = await dispatch({ id: "t", method: "tools.list", params: {} }, ctx());
    if (!res.ok) throw new Error(`tools.list failed: ${res.error.code} ${res.error.message}`);
    return (res.result as unknown as { tools: ToolInfo[] }).tools;
  }

  function fallbackCopy(name: string): string {
    const words = name.replace(/_/g, " ").trim();
    return words.length > 0 ? words.charAt(0).toUpperCase() + words.slice(1) : name;
  }

  test("returns a non-empty catalog of the agent's tools", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const tools = await list();
    expect(tools.length).toBeGreaterThan(0);
  });

  test("every tool carries the required fields with the right types", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    for (const t of await list()) {
      expect(typeof t.name).toBe("string");
      expect(t.name.length).toBeGreaterThan(0);
      expect(typeof t.label).toBe("string");
      expect(t.label.length).toBeGreaterThan(0);
      expect(typeof t.description).toBe("string");
      expect(t.description.length).toBeGreaterThan(0);
      expect(typeof t.available).toBe("boolean");
    }
  });

  test("every risk is one of the allowed values", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    for (const t of await list()) {
      expect(RISKS.has(t.risk)).toBe(true);
    }
  });

  test("every category is one of the allowed buckets", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    for (const t of await list()) {
      expect(CATEGORIES.has(t.category)).toBe(true);
    }
  });

  test("the label is a plain-language name, not the raw tool name", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    for (const t of await list()) {
      // No tool name leaks into the consumer-facing label (raw names use underscores).
      expect(t.label.includes("_")).toBe(false);
      expect(t.label).not.toBe(t.name);
    }
  });

  test("every registered tool has authored copy instead of the humanized fallback", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    for (const t of await list()) {
      const fallback = fallbackCopy(t.name);
      expect(t.label).not.toBe(fallback);
      expect(t.description).not.toBe(fallback);
    }
  });

  test("the catalog matches the registry one-for-one (no tool left undescribed)", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const tools = await list();
    const registryNames = [...createRegistry([...defaultTools(), makeAdminCase, ...browserTools()]).list().map((t) => t.name)].sort();
    const catalogNames = [...tools.map((t) => t.name)].sort();
    expect(catalogNames).toEqual(registryNames);
  });

  test("describes browser hover as a plain-language page action", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const hover = (await list()).find((t) => t.name === "browse_hover");
    expect(hover).toMatchObject({
      label: "Hover on a page",
      category: "browser",
      risk: "caution",
      available: true,
    });
    expect(hover?.description).toContain("reveal menus");
  });

  test("describes browser text finding as a plain-language page read", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const find = (await list()).find((t) => t.name === "browse_find_text");
    expect(find).toMatchObject({
      label: "Find page text",
      category: "browser",
      risk: "safe",
      available: true,
    });
    expect(find?.description).toContain("action targets");
    expect(find?.description).toContain("scroll to a match");
  });

  test("describes browser extraction as grouped page structure", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const extract = (await list()).find((t) => t.name === "browse_extract");
    expect(extract).toMatchObject({
      label: "Extract page items",
      category: "browser",
      risk: "safe",
      available: true,
    });
    expect(extract?.description).toContain("forms");
    expect(extract?.description).toContain("suggested actions");
  });

  test("describes browser upload as a plain-language page action", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const upload = (await list()).find((t) => t.name === "browse_upload_file");
    expect(upload).toMatchObject({
      label: "Upload a page file",
      category: "browser",
      risk: "caution",
      available: true,
    });
    expect(upload?.description).toContain("working folder");
  });

  test("describes browser download as a plain-language page action", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const download = (await list()).find((t) => t.name === "browse_download_file");
    expect(download).toMatchObject({
      label: "Download a page file",
      category: "browser",
      risk: "caution",
      available: true,
    });
    expect(download?.description).toContain("download to finish");
  });

  test("describes desktop drag as a plain-language screen action", async () => {
    if (process.platform !== "darwin") return;
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const windows = (await list()).find((t) => t.name === "desktop_list_windows");
    expect(windows).toMatchObject({
      label: "List app windows",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(windows?.description).toContain("running Mac apps");
    const context = (await list()).find((t) => t.name === "desktop_context");
    expect(context).toMatchObject({
      label: "Check current Mac context",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(context?.description).toContain("frontmost Mac app");
    const focus = (await list()).find((t) => t.name === "desktop_focus_window");
    expect(focus).toMatchObject({
      label: "Focus an app window",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(focus?.description).toContain("running Mac app");
    const closeWindow = (await list()).find((t) => t.name === "desktop_close_window");
    expect(closeWindow).toMatchObject({
      label: "Close a window",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(closeWindow?.description).toContain("save or discard sheets");
    const controls = (await list()).find((t) => t.name === "desktop_list_controls");
    expect(controls).toMatchObject({
      label: "List screen controls",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(controls?.description).toContain("suggested click, field, or draft plan arguments");
    const rightClick = (await list()).find((t) => t.name === "desktop_right_click_point");
    expect(rightClick).toMatchObject({
      label: "Right-click a screen point",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(rightClick?.description).toContain("context menu");
    const doubleClick = (await list()).find((t) => t.name === "desktop_double_click_point");
    expect(doubleClick).toMatchObject({
      label: "Double-click a screen point",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(doubleClick?.description).toContain("open or select");
    const shortcut = (await list()).find((t) => t.name === "desktop_shortcut");
    expect(shortcut).toMatchObject({
      label: "Press a shortcut",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(shortcut?.description).toContain("Command-F");
    const drag = (await list()).find((t) => t.name === "desktop_drag_point");
    expect(drag).toMatchObject({
      label: "Drag on the screen",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(drag?.description).toContain("Drag between two points");
    const execute = (await list()).find((t) => t.name === "desktop_execute");
    expect(execute).toMatchObject({
      label: "Run a Mac app plan",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(execute?.description).toContain("suggested next actions");
    const type = (await list()).find((t) => t.name === "desktop_type");
    expect(type).toMatchObject({
      label: "Type on the screen",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(type?.description).toContain("sensitive approval");
    const setValue = (await list()).find((t) => t.name === "desktop_set_value");
    expect(setValue).toMatchObject({
      label: "Set a screen field",
      category: "desktop",
      risk: "caution",
      available: false,
    });
    expect(setValue?.description).toContain("role or label");
  });

  test("describes Spotlight search as Mac file discovery that does not need the CU helper", async () => {
    if (process.platform !== "darwin") return;
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const spotlight = (await list()).find((t) => t.name === "spotlight_search");
    expect(spotlight).toMatchObject({
      label: "Search your Mac",
      category: "desktop",
      risk: "caution",
      available: true,
    });
    expect(spotlight?.description).toContain("Spotlight");
    expect(spotlight?.description).toContain("reveal/open");
  });

  test("describes Finder selection as Mac file context that does not need the CU helper", async () => {
    if (process.platform !== "darwin") return;
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const selection = (await list()).find((t) => t.name === "finder_selection");
    const openSelection = (await list()).find((t) => t.name === "finder_open_selection");
    expect(selection).toMatchObject({
      label: "Read Finder selection",
      category: "desktop",
      risk: "caution",
      available: true,
    });
    expect(selection?.description).toContain("Finder");
    expect(selection?.description).toContain("reveal/open");
    expect(openSelection).toMatchObject({
      label: "Open Finder selection",
      category: "desktop",
      risk: "caution",
      available: true,
    });
    expect(openSelection?.description).toContain("default Mac app");
  });

  test("describes admin case files as a plain-language Canvas ability", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const admin = (await list()).find((t) => t.name === "make_admin_case");
    expect(admin).toMatchObject({
      label: "Build an admin case",
      category: "other",
      risk: "safe",
      available: true,
    });
    expect(admin?.description).toContain("refunds");
    expect(admin?.description).toContain("submission plan");
  });

  test("describes local skills as safe chat abilities", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const skills = (await list()).find((t) => t.name === "skills_list");
    expect(skills).toMatchObject({
      label: "Find local skills",
      category: "other",
      risk: "safe",
      available: true,
    });
    expect(skills?.description).toContain("SKILL.md");
    expect(skills?.description).toContain("user");
    const read = (await list()).find((t) => t.name === "skills_read");
    expect(read).toMatchObject({
      label: "Read a local skill",
      category: "other",
      risk: "safe",
      available: true,
    });
    expect(read?.description).toContain("user");
  });

  test("describes MCP config review as a safe chat ability", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const listTool = (await list()).find((t) => t.name === "mcp_servers_list");
    expect(listTool).toMatchObject({
      label: "Find MCP servers",
      category: "other",
      risk: "safe",
      available: true,
    });
    expect(listTool?.description).toContain("secrets redacted");
    const readTool = (await list()).find((t) => t.name === "mcp_server_read");
    expect(readTool).toMatchObject({
      label: "Read MCP config",
      category: "other",
      risk: "safe",
      available: true,
    });
    expect(readTool?.description).toContain("without starting it");
    const probeTool = (await list()).find((t) => t.name === "mcp_server_tools_probe");
    expect(probeTool).toMatchObject({
      label: "Check MCP tools",
      category: "other",
      risk: "caution",
      available: true,
    });
    expect(probeTool?.description).toContain("without calling them");
    const callTool = (await list()).find((t) => t.name === "mcp_server_tool_call");
    expect(callTool).toMatchObject({
      label: "Call an MCP tool",
      category: "other",
      risk: "caution",
      available: true,
    });
    expect(callTool?.description).toContain("bounded redacted output");
  });

  test("describes subagents as a safe specialist-review ability", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const subagents = (await list()).find((t) => t.name === "ask_subagents");
    expect(subagents).toMatchObject({
      label: "Ask specialist reviewers",
      category: "other",
      risk: "safe",
      available: true,
    });
    expect(subagents?.description).toContain("read-only specialist subagents");
    expect(subagents?.description).toContain("synthesize");
  });

  test("desktop tools are unavailable when the computer-use sidecar is not installed", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const tools = await list();
    const desktop = tools.filter((t) => t.name.startsWith("desktop_"));
    // On darwin the desktop verbs are registered; off darwin there are none and this is vacuously true.
    for (const t of desktop) expect(t.available).toBe(false);
  });

  test("desktop tools become available when the sidecar binary is present", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-tools-list-cu-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, "#!/bin/sh\n");
    process.env["AGENT_CU_BIN"] = bin;
    try {
      const tools = await list();
      const desktop = tools.filter((t) => t.name.startsWith("desktop_"));
      for (const t of desktop) expect(t.available).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("non-desktop tools are always available", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const tools = await list();
    for (const t of tools.filter((x) => !x.name.startsWith("desktop_"))) {
      expect(t.available).toBe(true);
    }
  });
});
