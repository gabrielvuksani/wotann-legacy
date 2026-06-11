import { test, expect, describe, afterEach } from "bun:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dispatch, methodNames } from "../dispatch";
import type { RpcContext } from "../method";
import { createTurnHub } from "../turns";
import { scriptedProvider } from "../../providers/scripted";
import { createRegistry, defaultTools } from "../../tools/index";
import { makeAdminCase } from "../../tools/builtins/admin-case";
import { browserTools } from "../../browser";
import { ENGINE_PROTOCOL_VERSION } from "./health";

// health is the first call every paired client makes. Besides liveness + the host name, it now reports
// whether this Mac can do computer-use, so a client knows whether to offer the Accessibility grant flow
// without a separate (sidecar-spawning) cu.permission call. (#135)
describe("rpc/health", () => {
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
        rpcMethodNames: methodNames(),
        sessionsDir: join(tmpdir(), "agentic-health-sessions"),
        workspaceRoot: tmpdir(),
      },
      turns: createTurnHub(),
    };
  }

  async function health(): Promise<{
    status: string;
    name: string;
    engineProtocol: number;
    computerUse: boolean;
    rpcMethods: readonly string[];
    toolNames: readonly string[];
  }> {
    const res = await dispatch({ id: "h", method: "health", params: {} }, ctx());
    if (!res.ok) throw new Error(`health failed: ${res.error.code}`);
    return res.result as {
      status: string;
      name: string;
      engineProtocol: number;
      computerUse: boolean;
      rpcMethods: readonly string[];
      toolNames: readonly string[];
    };
  }

  test("reports liveness and the host name", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    const r = await health();
    expect(r.status).toBe("ok");
    expect(typeof r.name).toBe("string");
    expect(r.name.length).toBeGreaterThan(0);
    expect(r.engineProtocol).toBe(ENGINE_PROTOCOL_VERSION);
  });

  test("computerUse is false when the sidecar is not installed", async () => {
    process.env["AGENT_CU_BIN"] = "/no/such/wotann-cu";
    expect((await health()).computerUse).toBe(false);
  });

  test("computerUse is true when the sidecar binary is present", async () => {
    const dir = await mkdtemp(join(tmpdir(), "agentic-health-cu-"));
    const bin = join(dir, "wotann-cu");
    await writeFile(bin, "#!/bin/sh\n");
    process.env["AGENT_CU_BIN"] = bin;
    try {
      expect((await health()).computerUse).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("reports the RPC methods exposed by this daemon build", async () => {
    const r = await health();
    expect(r.rpcMethods).toContain("health");
    expect(r.rpcMethods).toContain("tools.list");
    expect(r.rpcMethods).toContain("journal.latest");
    expect(r.rpcMethods).toContain("improvements.latest");
    expect(r.rpcMethods).toContain("memory.scanSession");
    expect(r.rpcMethods).toContain("memory.recallSummary");
    expect(r.rpcMethods).toContain("browser.allowlist");
    expect(r.rpcMethods).toContain("browser.updateAllowlist");
  });

  test("reports tool names exposed by this daemon build", async () => {
    const r = await health();
    expect(r.toolNames).toContain("files_read");
    expect(r.toolNames).toContain("browse_find_text");
    expect(r.toolNames).toContain("browse_hover");
    expect(r.toolNames).toContain("browse_upload_file");
    expect(r.toolNames).toContain("browse_download_file");
    expect(r.toolNames).toContain("make_admin_case");
    expect(r.toolNames).toContain("skills_list");
    expect(r.toolNames).toContain("skills_read");
    expect(r.toolNames).toContain("mcp_servers_list");
    expect(r.toolNames).toContain("mcp_server_read");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_list_windows");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_context");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_focus_window");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_list_controls");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_double_click_point");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_right_click_point");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_drag_point");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_close_window");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_execute");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_wait_for");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_set_value");
    if (process.platform === "darwin") expect(r.toolNames).toContain("desktop_shortcut");
    if (process.platform === "darwin") expect(r.toolNames).toContain("finder_selection");
    if (process.platform === "darwin") expect(r.toolNames).toContain("finder_open_selection");
  });
});
