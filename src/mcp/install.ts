import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export interface McpInstallInput {
  readonly name: string;
  readonly command?: string;
  readonly url?: string;
  readonly args?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly disabled?: boolean;
}

export interface McpInstallResult {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly created: boolean;
  readonly disabled: boolean;
}

const NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

function installPath(): string {
  return resolve(process.env["WOTANN_MCP_INSTALL_CONFIG"] ?? join(homedir(), ".wotann", "mcp.json"));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readConfig(path: string): Promise<Record<string, unknown>> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
    return isObject(parsed) ? parsed : {};
  } catch (err) {
    if (typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "ENOENT") return {};
    throw err;
  }
}

export async function installMcpServer(input: McpInstallInput): Promise<McpInstallResult> {
  const name = input.name.trim();
  if (!NAME_RE.test(name)) throw new Error("MCP server names may use letters, numbers, dots, dashes, and underscores.");
  const command = input.command?.trim();
  const url = input.url?.trim();
  if ((command ? 1 : 0) + (url ? 1 : 0) !== 1) throw new Error("Provide either a command or a URL, not both.");
  if (url !== undefined && !/^https?:\/\//i.test(url)) throw new Error("MCP server URLs must start with http:// or https://.");
  const path = installPath();
  const config = await readConfig(path);
  const servers = isObject(config["mcpServers"]) ? { ...config["mcpServers"] } : {};
  const created = !isObject(servers[name]);
  const env = input.env ?? {};
  for (const [key, value] of Object.entries(env)) {
    if (!ENV_KEY_RE.test(key)) throw new Error("Environment keys must look like shell variable names.");
    if (value.length > 4_000) throw new Error(`Environment value for ${key} is too long.`);
  }
  const entry: Record<string, unknown> = {
    ...(command !== undefined ? { command } : { url, transport: "http" }),
    args: [...(input.args ?? [])],
    ...(Object.keys(env).length > 0 ? { env } : {}),
    disabled: input.disabled ?? false,
  };
  servers[name] = entry;
  const next = { ...config, mcpServers: servers };
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  // writeFile's mode only applies when the file is created. Updating a pre-existing config keeps its
  // old (possibly group/world-readable) permissions, so tighten owner-only on every write since this
  // file now holds env secrets. Mirrors token.ts; best-effort on platforms without POSIX modes.
  await chmod(path, 0o600).catch(() => {});
  return { id: `user/wotann-install/${name}`, name, path, created, disabled: entry["disabled"] === true };
}
