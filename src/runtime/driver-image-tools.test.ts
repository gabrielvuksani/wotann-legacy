import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

import { runTurn } from "./driver";
import { scriptedProvider } from "../providers/scripted";
import { readEvents } from "../sessions/store";
import { createRegistry, defineTool } from "../tools";
import type { RuntimeServices } from "./services";

describe("runtime/driver image-bearing tool results", () => {
  test("feeds a tool-produced image into the next model call as visual evidence", async () => {
    const sessionsDir = await mkdtemp(join(tmpdir(), "agentic-image-tool-sess-"));
    const workspaceRoot = await mkdtemp(join(tmpdir(), "agentic-image-tool-ws-"));
    try {
      const image = { imageUrl: "data:image/png;base64,abc", detail: "high" as const };
      const screenshot = defineTool({
        name: "fake_screenshot",
        description: "capture a test image",
        risk: "safe",
        schema: z.object({}),
        async run() {
          return { ok: true, content: "Captured screenshot.", images: [image] };
        },
      });
      const provider = scriptedProvider([
        { content: "", toolCalls: [{ id: "shot", name: "fake_screenshot", arguments: {} }] },
        { content: "I can inspect it now.", toolCalls: [] },
      ]);
      const services: RuntimeServices = {
        provider,
        registry: createRegistry([screenshot]),
        sessionsDir,
        workspaceRoot,
      };
      await runTurn(services, "visionTool", "Look at the screen.");

      const nextMessages = provider.calls[1]?.messages ?? [];
      expect(nextMessages.at(-1)).toEqual({
        role: "user",
        content: "Visual output from fake_screenshot. Use this image only as evidence for that tool result.",
        images: [image],
      });
    } finally {
      await rm(sessionsDir, { recursive: true, force: true });
      await rm(workspaceRoot, { recursive: true, force: true });
    }
  });

  test("withholds tool-produced images from a known text-only model and tells it why", async () => {
    const sessionsDir = await mkdtemp(join(tmpdir(), "agentic-image-tool-text-only-sess-"));
    const workspaceRoot = await mkdtemp(join(tmpdir(), "agentic-image-tool-text-only-ws-"));
    try {
      const image = { imageUrl: "data:image/png;base64,abc", detail: "high" as const };
      const screenshot = defineTool({
        name: "fake_screenshot",
        description: "capture a test image",
        risk: "safe",
        schema: z.object({}),
        async run() {
          return { ok: true, content: "Captured screenshot.", images: [image] };
        },
      });
      const provider = scriptedProvider([
        { content: "", toolCalls: [{ id: "shot", name: "fake_screenshot", arguments: {} }] },
        { content: "I will use text evidence instead.", toolCalls: [] },
      ]);
      const services: RuntimeServices = {
        provider,
        providerInfo: { kind: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b" },
        registry: createRegistry([screenshot]),
        sessionsDir,
        workspaceRoot,
      };
      await runTurn(services, "visionToolTextOnly", "Look at the screen.");

      const nextMessages = provider.calls[1]?.messages ?? [];
      const last = nextMessages.at(-1);
      expect(last?.role).toBe("user");
      expect(last?.content).toContain("cannot inspect image inputs");
      expect(last?.content).toContain("fake_screenshot");
      expect("images" in (last ?? {})).toBe(false);
      const events = await readEvents(sessionsDir, "visionToolTextOnly");
      expect(events.some((event) => event.kind === "image_omitted")).toBe(true);
    } finally {
      await rm(sessionsDir, { recursive: true, force: true });
      await rm(workspaceRoot, { recursive: true, force: true });
    }
  });

  test("strips user image attachments before calling a known text-only model", async () => {
    const sessionsDir = await mkdtemp(join(tmpdir(), "agentic-user-image-text-only-sess-"));
    const workspaceRoot = await mkdtemp(join(tmpdir(), "agentic-user-image-text-only-ws-"));
    try {
      const provider = scriptedProvider([{ content: "Please describe the image or switch models.", toolCalls: [] }]);
      const services: RuntimeServices = {
        provider,
        providerInfo: { kind: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b" },
        registry: createRegistry([]),
        sessionsDir,
        workspaceRoot,
      };
      await runTurn(
        services,
        "userImageTextOnly",
        "What is in this image?",
        undefined,
        [{ imageUrl: "data:image/png;base64,abc", detail: "auto" }],
      );

      const firstMessages = provider.calls[0]?.messages ?? [];
      const last = firstMessages.at(-1);
      expect(last?.role).toBe("user");
      expect(last?.content).toContain("attached image");
      expect(last?.content).toContain("cannot inspect image inputs");
      expect("images" in (last ?? {})).toBe(false);
      const events = await readEvents(sessionsDir, "userImageTextOnly");
      expect(events.some((event) => event.kind === "image_omitted")).toBe(true);
    } finally {
      await rm(sessionsDir, { recursive: true, force: true });
      await rm(workspaceRoot, { recursive: true, force: true });
    }
  });

  test("does not offer screenshot and visual point tools to a known text-only model", async () => {
    const sessionsDir = await mkdtemp(join(tmpdir(), "agentic-image-tool-filter-sess-"));
    const workspaceRoot = await mkdtemp(join(tmpdir(), "agentic-image-tool-filter-ws-"));
    try {
      const makeTool = (name: string) => defineTool({
        name,
        description: name,
        risk: "caution",
        schema: z.object({}),
        async run() {
          return { ok: true, content: "ok" };
        },
      });
      const provider = scriptedProvider([{ content: "ok", toolCalls: [] }]);
      const services: RuntimeServices = {
        provider,
        providerInfo: { kind: "nvidia", model: "nvidia/nemotron-3-ultra-550b-a55b" },
        registry: createRegistry([
          makeTool("desktop_read"),
          makeTool("desktop_screenshot"),
          makeTool("desktop_click_point"),
          makeTool("desktop_drag_point"),
          makeTool("browse_screenshot"),
        ]),
        sessionsDir,
        workspaceRoot,
      };
      await runTurn(services, "imageToolFilter", "What can you use?");

      const toolNames = (provider.calls[0]?.tools ?? []).map((tool) => tool.name);
      expect(toolNames).toContain("desktop_read");
      expect(toolNames).not.toContain("desktop_screenshot");
      expect(toolNames).not.toContain("desktop_click_point");
      expect(toolNames).not.toContain("desktop_drag_point");
      expect(toolNames).not.toContain("browse_screenshot");
    } finally {
      await rm(sessionsDir, { recursive: true, force: true });
      await rm(workspaceRoot, { recursive: true, force: true });
    }
  });
});
