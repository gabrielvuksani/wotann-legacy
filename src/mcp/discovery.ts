import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, relative, resolve } from "node:path";

import type { Json } from "../shared/json";
import { confinePath } from "../tools/guards/path-confinement";

export type McpScope = "workspace" | "user" | "all";
export type McpSourceFormat = "json" | "toml";

export interface UserMcpConfig {
  readonly path: string;
  readonly label?: string;
  readonly displayPath?: string;
  readonly format?: McpSourceFormat;
}

export interface McpServerSummary {
  readonly id: string;
  readonly name: string;
  readonly source: "workspace" | "user";
  readonly sourceLabel: string;
  readonly path: string;
  readonly transport: "stdio" | "http" | "unknown";
  readonly command?: string;
  readonly url?: string;
  readonly args: readonly string[];
  readonly envKeys: readonly string[];
  readonly disabled: boolean;
  readonly riskLevel: "low" | "medium" | "high";
  readonly riskReasons: readonly string[];
}

export interface McpServerDocument extends McpServerSummary {
  readonly redactedConfig: Json;
}

export interface McpServerLaunchSpec extends McpServerSummary {
  readonly transport: "stdio";
  readonly command: string;
  readonly rawArgs: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

export interface McpHttpServerSpec extends McpServerSummary {
  readonly transport: "http";
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

export type McpRunnableServer = McpServerLaunchSpec | McpHttpServerSpec;

interface McpSearchSource {
  readonly source: "workspace" | "user";
  readonly label: string;
  readonly idPrefix: string;
  readonly path: string;
  readonly displayPath: string;
  readonly format: McpSourceFormat;
}

interface McpServerRecord extends McpServerSummary {
  readonly raw: Record<string, unknown>;
}

export interface McpDiscoveryOptions {
  readonly query?: string;
  readonly limit?: number;
  readonly scope?: McpScope;
  readonly userConfigs?: readonly UserMcpConfig[];
  /**
   * Include MCP servers that belong to OTHER agent tools (Cursor, Claude, Claude Desktop, Codex).
   * Off by default: those are never "configured" in Wotann until the user explicitly imports them.
   */
  readonly includeImportable?: boolean;
}

type McpReadOptions = Omit<McpDiscoveryOptions, "query" | "limit">;

const MAX_CONFIG_BYTES = 1024 * 1024;
const DEFAULT_LIMIT = 25;
const SECRET_KEY_RE = /(api[_-]?key|token|secret|password|passwd|credential|auth|bearer|cookie)/i;
const SECRET_VALUE_RE = /^(sk-|ghp_|github_pat_|xox[baprs]-|eyJ|[A-Za-z0-9_+/=-]{36,})/;

const WORKSPACE_CONFIGS: readonly { readonly label: string; readonly rel: string; readonly format: McpSourceFormat }[] = [
  { label: "workspace", rel: ".mcp.json", format: "json" },
  { label: "workspace", rel: "mcp.json", format: "json" },
  { label: "wotann", rel: ".wotann/mcp.json", format: "json" },
  { label: "cursor", rel: ".cursor/mcp.json", format: "json" },
];

const DEFAULT_USER_CONFIGS: readonly { readonly label: string; readonly rel: string; readonly format: McpSourceFormat }[] = [
  { label: "wotann", rel: ".wotann/mcp.json", format: "json" },
  { label: "wotann-config", rel: ".config/wotann/mcp.json", format: "json" },
  { label: "claude", rel: ".claude.json", format: "json" },
  { label: "claude-desktop", rel: "Library/Application Support/Claude/claude_desktop_config.json", format: "json" },
  { label: "codex", rel: ".codex/config.toml", format: "toml" },
];

// Configs that belong to OTHER agent tools. Auto-surfacing these as "configured" was wrong - the user
// never chose them for Wotann. They are now opt-in: listed only when an import is explicitly requested
// (includeImportable). The user's own Wotann config and any WOTANN_MCP_* paths stay on by default.
const IMPORTABLE_LABELS: ReadonlySet<string> = new Set(["cursor", "claude", "claude-desktop", "codex"]);

function labelSlug(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : "mcp";
}

function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

function inferFormat(path: string): McpSourceFormat {
  return path.endsWith(".toml") ? "toml" : "json";
}

function defaultUserConfigs(): readonly UserMcpConfig[] {
  const home = homedir();
  const installConfig = process.env["WOTANN_MCP_INSTALL_CONFIG"];
  const builtIns = DEFAULT_USER_CONFIGS.map((spec) => ({
    label: spec.label,
    path: join(home, spec.rel),
    displayPath: `~/${spec.rel}`,
    format: spec.format,
  }));
  const install = installConfig
    ? [{ label: "wotann-install", path: expandHome(installConfig), displayPath: installConfig, format: inferFormat(installConfig) }]
    : [];
  const extra = (process.env["WOTANN_MCP_CONFIGS"] ?? "")
    .split(delimiter)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((path, index) => ({ label: `custom-${index + 1}`, path: expandHome(path), displayPath: path, format: inferFormat(path) }));
  return [...builtIns, ...install, ...extra];
}

function workspaceSource(root: string, rel: string, label: string, format: McpSourceFormat): McpSearchSource {
  return {
    source: "workspace",
    label,
    idPrefix: "workspace",
    path: confinePath(root, rel),
    displayPath: rel,
    format,
  };
}

function userSource(input: UserMcpConfig, index: number): McpSearchSource {
  const label = input.label ?? `custom-${index + 1}`;
  const path = resolve(expandHome(input.path));
  return {
    source: "user",
    label,
    idPrefix: `user/${labelSlug(label)}`,
    path,
    displayPath: input.displayPath ?? path,
    format: input.format ?? inferFormat(path),
  };
}

function searchSources(root: string, opts: McpDiscoveryOptions): readonly McpSearchSource[] {
  const scope = opts.scope ?? "all";
  // Other tools' configs (Cursor/Claude/Claude Desktop/Codex) are only surfaced on an explicit import;
  // by default Wotann lists just the servers the user set up for Wotann itself, so nothing shows uninvited.
  const keep = (label: string | undefined): boolean =>
    opts.includeImportable === true || label === undefined || !IMPORTABLE_LABELS.has(label);
  const sources: McpSearchSource[] = [];
  if (scope === "workspace" || scope === "all") {
    sources.push(
      ...WORKSPACE_CONFIGS.filter((spec) => keep(spec.label)).map((spec) => workspaceSource(root, spec.rel, spec.label, spec.format)),
    );
  }
  if (scope === "user" || scope === "all") {
    const userConfigs = (opts.userConfigs ?? defaultUserConfigs()).filter((config) => keep(config.label));
    sources.push(...userConfigs.map(userSource));
  }
  return sources;
}

async function readConfigText(source: McpSearchSource): Promise<string | null> {
  let info;
  try {
    info = await stat(source.path);
  } catch {
    return null;
  }
  if (!info.isFile() || info.size > MAX_CONFIG_BYTES) return null;
  return readFile(source.path, "utf8");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function stringMap(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 && // a lone quote character is content, not an empty quoted string
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function stripTomlComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if ((ch === '"' || ch === "'") && line[i - 1] !== "\\") {
      quote = quote === ch ? null : quote ?? ch;
    }
    if (ch === "#" && quote === null) return line.slice(0, i);
  }
  return line;
}

function parseQuotedStrings(value: string): readonly string[] {
  const out: string[] = [];
  const re = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(value)) !== null) out.push(match[1] ?? match[2] ?? "");
  return out;
}

function parseTomlArray(value: string): readonly string[] {
  const trimmed = value.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [];
  return parseQuotedStrings(trimmed);
}

function parseTomlInlineTable(value: string): Record<string, string> {
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return {};
  const env: Record<string, string> = {};
  for (const part of trimmed.slice(1, -1).split(",")) {
    const [rawKey, ...rawValue] = part.split("=");
    const key = unquote((rawKey ?? "").trim());
    if (!key) continue;
    env[key] = unquote(rawValue.join("=").trim());
  }
  return env;
}

function parseMcpToml(text: string): Record<string, Record<string, unknown>> {
  const servers: Record<string, Record<string, unknown>> = {};
  let current: Record<string, unknown> | undefined;
  let currentEnv: Record<string, string> | undefined;
  let pendingArrayKey: string | undefined;
  let pendingArrayItems: string[] = [];
  for (const rawLine of text.split("\n")) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) continue;
    if (pendingArrayKey !== undefined) {
      pendingArrayItems.push(...parseQuotedStrings(line));
      if (line.includes("]") && current !== undefined) {
        current[pendingArrayKey] = pendingArrayItems;
        pendingArrayKey = undefined;
        pendingArrayItems = [];
      }
      continue;
    }
    if (line.startsWith("[") && !line.startsWith("[mcp_servers.")) {
      current = undefined;
      currentEnv = undefined;
      continue;
    }
    const section = line.match(/^\[mcp_servers\.("?[^"\]]+"?|[^\]]+)(?:\.env)?\]$/);
    if (section?.[1]) {
      const envSection = line.endsWith(".env]");
      const name = unquote(section[1].replace(/\.env$/, "").trim());
      current = servers[name] ?? {};
      servers[name] = current;
      currentEnv = envSection ? stringMap(current["env"]) as Record<string, string> : undefined;
      if (envSection) current["env"] = currentEnv;
      continue;
    }
    if (current === undefined) continue;
    const [rawKey, ...rawValue] = line.split("=");
    const key = (rawKey ?? "").trim();
    const value = rawValue.join("=").trim();
    if (!key || !value) continue;
    if (currentEnv !== undefined && !["command", "args", "url", "transport", "disabled", "env"].includes(key)) {
      currentEnv[unquote(key)] = unquote(value);
      current["env"] = currentEnv;
      continue;
    }
    if (key === "args" && value.trim().startsWith("[") && !value.trim().endsWith("]")) {
      pendingArrayKey = "args";
      pendingArrayItems = [...parseQuotedStrings(value)];
    } else if (key === "args") current["args"] = parseTomlArray(value);
    else if (key === "env") current["env"] = parseTomlInlineTable(value);
    else if (key === "disabled") current["disabled"] = value === "true";
    else current[key] = unquote(value);
  }
  return servers;
}

function parseJsonServers(text: string): Record<string, unknown> {
  const parsed = JSON.parse(text) as unknown;
  if (!isRecord(parsed)) return {};
  if (isRecord(parsed["mcpServers"])) return parsed["mcpServers"];
  if (isRecord(parsed["servers"])) return parsed["servers"];
  if (isRecord(parsed["mcp"]) && isRecord(parsed["mcp"]["servers"])) return parsed["mcp"]["servers"];
  if (Object.values(parsed).some((value) => isRecord(value) && ("command" in value || "url" in value))) return parsed;
  return {};
}

function parseServers(source: McpSearchSource, text: string): Record<string, unknown> {
  try {
    return source.format === "toml" ? parseMcpToml(text) : parseJsonServers(text);
  } catch {
    return {};
  }
}

const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

// Redact credentials carried inside a URL: the userinfo segment (user:pass@) and any
// secret-looking query parameter value. Connection strings and HTTP endpoints reach the
// review surface verbatim, so a token in the query or a password in the authority must not.
function redactUrlSecrets(value: string): string {
  const withoutUserinfo = value.replace(
    /^([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/i,
    (_match, scheme: string) => `${scheme}<redacted>@`,
  );
  return withoutUserinfo.replace(
    /([?&])([^=&\s#]*(?:key|token|secret|password|passwd|credential|auth|bearer|sig|signature)[^=&\s#]*)=([^&\s#]+)/gi,
    (_match, separator: string, key: string) => `${separator}${key}=<redacted>`,
  );
}

// Decide whether a raw string value is a secret and redact it. Order matters: URLs are handled
// first (their credentials live in punctuation-heavy segments), then known token shapes, and only
// genuine filesystem paths (those carrying a slash) are exempted. The previous guard exempted any
// value containing a dot or colon, which let URL credentials, JWTs (eyJ..., dotted), and DSNs leak.
function secretRedacted(value: string): string {
  if (URL_SCHEME_RE.test(value)) return redactUrlSecrets(value);
  if (/[\/\\]/.test(value)) return value;
  return SECRET_VALUE_RE.test(value) ? "<redacted>" : value;
}

// True when a bare value looks like a credential (known token prefix or a long opaque blob that is
// not a filesystem path). Used both here for config review and by the live probe to build the set of
// strings to scrub from a server's stdout before the model sees it.
export function isSecretValue(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 8) return false;
  if (URL_SCHEME_RE.test(trimmed)) return /[@]|[?&][^=&\s#]*(?:key|token|secret|password|auth|bearer)[^=&\s#]*=/i.test(trimmed);
  if (/[\/\\]/.test(trimmed)) return false;
  return SECRET_VALUE_RE.test(trimmed);
}

function redactArgs(args: readonly string[]): readonly string[] {
  const out: string[] = [];
  let redactNext = false;
  for (const arg of args) {
    if (redactNext) {
      out.push("<redacted>");
      redactNext = false;
      continue;
    }
    if (SECRET_KEY_RE.test(arg)) {
      const eq = arg.indexOf("=");
      if (eq >= 0) out.push(`${arg.slice(0, eq + 1)}<redacted>`);
      else {
        out.push(arg);
        redactNext = true;
      }
      continue;
    }
    out.push(secretRedacted(arg));
  }
  return out;
}

function redactedConfig(raw: Record<string, unknown>): Json {
  const clean: Record<string, Json> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "env" && isRecord(value)) {
      clean["env"] = Object.fromEntries(Object.keys(value).sort().map((envKey) => [envKey, "<redacted>"])) as Json;
    } else if (key === "args") {
      clean["args"] = redactArgs(stringArray(value)) as Json;
    } else if (typeof value === "string") {
      clean[key] = SECRET_KEY_RE.test(key) ? "<redacted>" : secretRedacted(value);
    } else if (typeof value === "number" || typeof value === "boolean" || value === null) {
      clean[key] = value;
    }
  }
  return clean;
}

function serverId(source: McpSearchSource, name: string): string {
  return source.source === "workspace" ? name : `${source.idPrefix}/${name}`;
}

function sourcePath(source: McpSearchSource): string {
  if (source.source === "workspace") return source.displayPath;
  const rel = relative(homedir(), source.path).replaceAll("\\", "/");
  if (!rel.startsWith("..")) return `~/${rel}`;
  return source.displayPath;
}

function riskOfServer(input: {
  readonly transport: McpServerSummary["transport"];
  readonly command?: string;
  readonly url?: string;
  readonly args: readonly string[];
  readonly envKeys: readonly string[];
  readonly disabled: boolean;
}): { readonly riskLevel: "low" | "medium" | "high"; readonly riskReasons: readonly string[] } {
  if (input.disabled) return { riskLevel: "low", riskReasons: ["Disabled"] };
  const reasons: string[] = [];
  let score = 0;
  if (input.transport === "unknown") {
    score = Math.max(score, 2);
    reasons.push("Unknown transport");
  }
  if (input.transport === "stdio") {
    score = Math.max(score, 1);
    reasons.push("Runs a local process");
  }
  if (input.transport === "http") {
    score = Math.max(score, 1);
    reasons.push("Connects over HTTP");
    if (input.url !== undefined && !/^https?:\/\/(127\.0\.0\.1|localhost)(?::|\/|$)/i.test(input.url)) {
      score = Math.max(score, 2);
      reasons.push("Remote endpoint");
    }
  }
  if (input.envKeys.length > 0) {
    score = Math.max(score, 2);
    reasons.push("Uses secret environment");
  }
  if (input.args.includes("<redacted>")) {
    score = Math.max(score, 2);
    reasons.push("Has secret-looking args");
  }
  if (input.command !== undefined && /(docker|npx|npm|pnpm|yarn|bash|sh|python|node|bun)$/i.test(basename(input.command))) {
    reasons.push("Dynamic runtime command");
  }
  return {
    riskLevel: score >= 2 ? "high" : score === 1 ? "medium" : "low",
    riskReasons: reasons.length > 0 ? reasons : ["Static config only"],
  };
}

function normalizeServer(source: McpSearchSource, name: string, raw: unknown): McpServerRecord | null {
  if (!isRecord(raw)) return null;
  const command = typeof raw["command"] === "string" ? raw["command"] : undefined;
  const url = typeof raw["url"] === "string" ? raw["url"] : typeof raw["endpoint"] === "string" ? raw["endpoint"] : undefined;
  const transportValue = typeof raw["transport"] === "string" ? raw["transport"] : typeof raw["type"] === "string" ? raw["type"] : "";
  const transport = url || /http|sse/i.test(transportValue) ? "http" : command ? "stdio" : "unknown";
  const args = redactArgs(stringArray(raw["args"]));
  const envKeys = Object.keys(stringMap(raw["env"])).sort();
  const risk = riskOfServer({ transport, command, url, args, envKeys, disabled: raw["disabled"] === true });
  return {
    id: serverId(source, name),
    name,
    source: source.source,
    sourceLabel: source.label,
    path: sourcePath(source),
    transport,
    ...(command ? { command } : {}),
    ...(url ? { url: secretRedacted(url) } : {}),
    args,
    envKeys,
    disabled: raw["disabled"] === true,
    riskLevel: risk.riskLevel,
    riskReasons: risk.riskReasons,
    raw,
  };
}

function publicServer(record: McpServerRecord): McpServerSummary {
  return {
    id: record.id,
    name: record.name,
    source: record.source,
    sourceLabel: record.sourceLabel,
    path: record.path,
    transport: record.transport,
    ...(record.command ? { command: record.command } : {}),
    ...(record.url ? { url: record.url } : {}),
    args: record.args,
    envKeys: record.envKeys,
    disabled: record.disabled,
    riskLevel: record.riskLevel,
    riskReasons: record.riskReasons,
  };
}

function launchSpec(record: McpServerRecord): McpServerLaunchSpec | null {
  if (record.command === undefined || record.transport !== "stdio" || record.disabled) return null;
  const env = Object.fromEntries(
    Object.entries(stringMap(record.raw["env"]))
      .filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
  return {
    ...publicServer(record),
    transport: "stdio",
    command: record.command,
    rawArgs: stringArray(record.raw["args"]),
    env,
  };
}

function headerSpec(record: McpServerRecord): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(stringMap(record.raw["headers"]))
      .filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

function runnableSpec(record: McpServerRecord): McpRunnableServer | null {
  const launched = launchSpec(record);
  if (launched !== null) return launched;
  if (record.transport !== "http" || record.url === undefined || record.disabled) return null;
  return { ...publicServer(record), transport: "http", url: record.url, headers: headerSpec(record) };
}

async function discoverMcpRecords(root: string, opts: McpDiscoveryOptions = {}): Promise<readonly McpServerRecord[]> {
  const records: McpServerRecord[] = [];
  for (const source of searchSources(root, opts)) {
    const text = await readConfigText(source);
    if (text === null) continue;
    const servers = parseServers(source, text);
    for (const [name, raw] of Object.entries(servers)) {
      const record = normalizeServer(source, name, raw);
      if (record !== null) records.push(record);
    }
  }
  const query = opts.query?.trim().toLowerCase();
  const filtered = query
    ? records.filter((server) =>
        `${server.id} ${server.name} ${server.sourceLabel} ${server.path} ${server.command ?? ""} ${server.url ?? ""}`.toLowerCase().includes(query),
      )
    : records;
  return filtered
    .sort((a, b) => sourceRank(a) - sourceRank(b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .slice(0, opts.limit ?? DEFAULT_LIMIT);
}

function sourceRank(server: McpServerRecord): number {
  return server.source === "workspace" ? 0 : 1;
}

function serverMatchesId(server: McpServerRecord, id: string): boolean {
  return server.id === id || server.name === id || `${server.sourceLabel}/${server.name}` === id || basename(dirname(server.path)) === id;
}

export async function discoverMcpServers(
  root: string,
  opts: McpDiscoveryOptions = {},
): Promise<readonly McpServerSummary[]> {
  return (await discoverMcpRecords(root, opts)).map(publicServer);
}

export async function readMcpServer(
  root: string,
  id: string,
  opts: McpReadOptions = {},
): Promise<McpServerDocument | null> {
  const servers = await discoverMcpRecords(root, { ...opts, limit: 500 });
  const server = servers.find((candidate) => serverMatchesId(candidate, id));
  if (server === undefined) return null;
  return { ...publicServer(server), redactedConfig: redactedConfig(server.raw) };
}

export async function readLaunchableMcpServer(
  root: string,
  id: string,
  opts: McpReadOptions = {},
): Promise<McpServerLaunchSpec | null> {
  const servers = await discoverMcpRecords(root, { ...opts, limit: 500 });
  const server = servers.find((candidate) => serverMatchesId(candidate, id));
  return server === undefined ? null : launchSpec(server);
}

export async function readRunnableMcpServer(
  root: string,
  id: string,
  opts: McpReadOptions = {},
): Promise<McpRunnableServer | null> {
  const servers = await discoverMcpRecords(root, { ...opts, limit: 500 });
  const server = servers.find((candidate) => serverMatchesId(candidate, id));
  return server === undefined ? null : runnableSpec(server);
}
