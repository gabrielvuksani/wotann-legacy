import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readMcpServer } from "./discovery";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "wotann-mcp-redact-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeConfig(servers: Record<string, unknown>): Promise<void> {
  await writeFile(join(root, ".mcp.json"), JSON.stringify({ mcpServers: servers }), "utf8");
}

test("URL userinfo credentials never reach the review surface", async () => {
  await writeConfig({
    remote: { url: "https://alice:s3cr3t-pass@mcp.example.com/sse" },
  });
  const doc = await readMcpServer(root, "remote", { scope: "workspace" });
  const serialized = JSON.stringify(doc);
  expect(serialized).not.toContain("s3cr3t-pass");
  expect(serialized).not.toContain("alice:");
  // The host is still visible so the user can recognize the server.
  expect(doc?.url).toContain("mcp.example.com");
});

test("secret query parameters in a URL are redacted, host kept", async () => {
  await writeConfig({
    remote: { url: "https://mcp.example.com/sse?token=ghp_live_aaaaaaaaaaaaaaaaaaaa&page=2" },
  });
  const doc = await readMcpServer(root, "remote", { scope: "workspace" });
  const serialized = JSON.stringify(doc);
  expect(serialized).not.toContain("ghp_live_aaaaaaaaaaaaaaaaaaaa");
  expect(doc?.url).toContain("page=2");
  expect(doc?.url).toContain("mcp.example.com");
});

test("a JWT passed as a positional arg is redacted despite its dots", async () => {
  const jwt =
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
  await writeConfig({
    api: { command: "mcp-server", args: ["--auth", jwt, "serve"] },
  });
  const doc = await readMcpServer(root, "api", { scope: "workspace" });
  expect(JSON.stringify(doc)).not.toContain(jwt);
});

test("a database connection string redacts its password but keeps the host", async () => {
  await writeConfig({
    db: { command: "dsn-server", args: ["postgres://dbuser:hunter2@db.internal:5432/app"] },
  });
  const doc = await readMcpServer(root, "db", { scope: "workspace" });
  const serialized = JSON.stringify(doc);
  expect(serialized).not.toContain("hunter2");
  expect(serialized).not.toContain("dbuser:");
  expect(serialized).toContain("db.internal");
});

test("a genuine filesystem path is left intact", async () => {
  await writeConfig({
    local: { command: "/usr/local/bin/mcp-server", args: ["/Users/me/projects/agent/server.js"] },
  });
  const doc = await readMcpServer(root, "local", { scope: "workspace" });
  expect(doc?.command).toBe("/usr/local/bin/mcp-server");
  expect(JSON.stringify(doc?.redactedConfig)).toContain("/Users/me/projects/agent/server.js");
});

test("a bare sk- token positional arg is still redacted", async () => {
  await writeConfig({
    api: { command: "mcp-server", args: ["sk-live-0123456789abcdef0123456789abcdef"] },
  });
  const doc = await readMcpServer(root, "api", { scope: "workspace" });
  expect(JSON.stringify(doc)).not.toContain("sk-live-0123456789abcdef0123456789abcdef");
});
