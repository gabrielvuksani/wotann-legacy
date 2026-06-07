import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

import { runTurn } from "./driver";
import { scriptedProvider } from "../providers/scripted";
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
});
