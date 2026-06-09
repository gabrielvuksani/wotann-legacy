import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, join, relative, resolve } from "node:path";

import { confinePath } from "../tools/guards/path-confinement";

export type SkillScope = "workspace" | "user" | "all";

export interface UserSkillRoot {
  readonly root: string;
  readonly label?: string;
  readonly displayRoot?: string;
}

export interface SkillSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly path: string;
  readonly bytes: number;
  readonly source: "workspace" | "user";
  readonly sourceLabel: string;
}

export interface SkillDocument extends SkillSummary {
  readonly content: string;
  readonly truncated: boolean;
}

interface SkillSearchSource {
  readonly source: "workspace" | "user";
  readonly label: string;
  readonly idPrefix: string;
  readonly root: string;
  readonly displayRoot: string;
  readonly searchRoots: readonly string[];
}

interface SkillRecord extends SkillSummary {
  readonly root: string;
  readonly relPath: string;
}

export interface SkillDiscoveryOptions {
  readonly query?: string;
  readonly limit?: number;
  readonly scope?: SkillScope;
  readonly userRoots?: readonly UserSkillRoot[];
}

type SkillReadOptions = Omit<SkillDiscoveryOptions, "query" | "limit">;

const WORKSPACE_SEARCH_ROOTS = ["SKILL.md", "skills", ".wotann/skills", ".agent/skills"] as const;
const USER_SEARCH_ROOTS = ["."] as const;
const MAX_SKILL_FILES = 500;
const MAX_LIST_BYTES = 24 * 1024;
const DEFAULT_READ_BYTES = 96 * 1024;
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".build"]);
const DEFAULT_USER_SKILL_ROOTS: readonly { readonly label: string; readonly rel: string }[] = [
  { label: "wotann", rel: ".wotann/skills" },
  { label: "wotann-config", rel: ".config/wotann/skills" },
  { label: "codex", rel: ".codex/skills" },
  { label: "agents", rel: ".agents/skills" },
  { label: "claude", rel: ".claude/skills" },
];

async function readPrefix(path: string, maxBytes: number): Promise<Buffer> {
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.alloc(maxBytes);
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function firstHeading(text: string): string | undefined {
  for (const line of text.split("\n")) {
    const match = line.match(/^#\s+(.+)$/);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

function firstParagraph(text: string): string | undefined {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed === "---") continue;
    if (/^[a-zA-Z0-9_-]+:\s*/.test(trimmed)) continue;
    return trimmed;
  }
  return undefined;
}

function frontmatter(text: string): { readonly name?: string; readonly description?: string } {
  if (!text.startsWith("---\n")) return {};
  const end = text.indexOf("\n---", 4);
  if (end < 0) return {};
  let name: string | undefined;
  let description: string | undefined;
  for (const line of text.slice(4, end).split("\n")) {
    const match = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!match?.[1]) continue;
    if (match[1] === "name") name = stripQuotes(match[2] ?? "");
    if (match[1] === "description") description = stripQuotes(match[2] ?? "");
  }
  return { ...(name ? { name } : {}), ...(description ? { description } : {}) };
}

function idFromPath(path: string): string {
  return path.endsWith("/SKILL.md") ? path.slice(0, -"/SKILL.md".length) : path;
}

function skillId(source: SkillSearchSource, relPath: string): string {
  const localId = idFromPath(relPath).replaceAll("\\", "/");
  return source.source === "workspace" ? localId : `${source.idPrefix}/${localId}`;
}

function displayPath(source: SkillSearchSource, relPath: string): string {
  const normalized = relPath.replaceAll("\\", "/");
  if (source.source === "workspace") return normalized;
  return `${source.displayRoot.replace(/\/$/, "")}/${normalized}`;
}

function labelSlug(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : "skills";
}

function userRootFromInput(input: UserSkillRoot, index: number): SkillSearchSource {
  const label = input.label ?? `custom-${index + 1}`;
  const root = resolve(input.root);
  return {
    source: "user",
    label,
    idPrefix: `user/${labelSlug(label)}`,
    root,
    displayRoot: input.displayRoot ?? root,
    searchRoots: USER_SEARCH_ROOTS,
  };
}

function defaultUserRoots(): readonly UserSkillRoot[] {
  const home = homedir();
  const builtIns = DEFAULT_USER_SKILL_ROOTS.map((spec) => ({
    label: spec.label,
    root: join(home, spec.rel),
    displayRoot: `~/${spec.rel}`,
  }));
  const extra = (process.env["WOTANN_SKILL_DIRS"] ?? "")
    .split(delimiter)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((root, index) => ({ label: `custom-${index + 1}`, root }));
  return [...builtIns, ...extra];
}

function searchSources(root: string, opts: SkillDiscoveryOptions): readonly SkillSearchSource[] {
  const scope = opts.scope ?? "all";
  const sources: SkillSearchSource[] = [];
  if (scope === "workspace" || scope === "all") {
    sources.push({
      source: "workspace",
      label: "workspace",
      idPrefix: "workspace",
      root,
      displayRoot: "",
      searchRoots: WORKSPACE_SEARCH_ROOTS,
    });
  }
  if (scope === "user" || scope === "all") {
    const userRoots = opts.userRoots ?? defaultUserRoots();
    sources.push(...userRoots.map(userRootFromInput));
  }
  return sources;
}

function publicSkill(record: SkillRecord): SkillSummary {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    path: record.path,
    bytes: record.bytes,
    source: record.source,
    sourceLabel: record.sourceLabel,
  };
}

async function maybeSkillFile(source: SkillSearchSource, relPath: string): Promise<SkillRecord | null> {
  const abs = confinePath(source.root, relPath);
  let info;
  try {
    info = await stat(abs);
  } catch {
    return null;
  }
  if (!info.isFile()) return null;
  const buffer = await readPrefix(abs, MAX_LIST_BYTES);
  const text = buffer.subarray(0, MAX_LIST_BYTES).toString("utf8");
  const meta = frontmatter(text);
  const rel = relative(confinePath(source.root, "."), abs).replaceAll("\\", "/");
  const id = skillId(source, rel);
  const name = meta.name ?? firstHeading(text) ?? basename(id);
  const description = meta.description ?? firstParagraph(text) ?? "Local reusable workflow instructions.";
  return {
    id,
    name,
    description,
    path: displayPath(source, rel),
    bytes: info.size,
    source: source.source,
    sourceLabel: source.label,
    root: source.root,
    relPath: rel,
  };
}

async function walkForSkillFiles(source: SkillSearchSource, relDir: string, out: SkillRecord[]): Promise<void> {
  if (out.length >= MAX_SKILL_FILES) return;
  const absDir = confinePath(source.root, relDir);
  let entries;
  try {
    entries = await readdir(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= MAX_SKILL_FILES) return;
    const relPath = join(relDir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walkForSkillFiles(source, relPath, out);
      continue;
    }
    if (entry.isFile() && entry.name === "SKILL.md") {
      const skill = await maybeSkillFile(source, relPath);
      if (skill !== null) out.push(skill);
    }
  }
}

async function discoverSkillRecords(root: string, opts: SkillDiscoveryOptions = {}): Promise<readonly SkillRecord[]> {
  const found: SkillRecord[] = [];
  for (const source of searchSources(root, opts)) {
    for (const relPath of source.searchRoots) {
      if (found.length >= MAX_SKILL_FILES) break;
      if (relPath.endsWith(".md")) {
        const skill = await maybeSkillFile(source, relPath);
        if (skill !== null) found.push(skill);
      } else {
        await walkForSkillFiles(source, relPath, found);
      }
    }
  }
  const query = opts.query?.trim().toLowerCase();
  const filtered = query
    ? found.filter((skill) =>
        `${skill.id} ${skill.name} ${skill.description} ${skill.path} ${skill.sourceLabel}`.toLowerCase().includes(query),
      )
    : found;
  const limit = opts.limit ?? 25;
  return filtered
    .sort((a, b) => sourceRank(a) - sourceRank(b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

function sourceRank(skill: SkillRecord): number {
  return skill.source === "workspace" ? 0 : 1;
}

export async function discoverSkills(
  root: string,
  opts: SkillDiscoveryOptions = {},
): Promise<readonly SkillSummary[]> {
  return (await discoverSkillRecords(root, opts)).map(publicSkill);
}

function skillMatchesId(skill: SkillRecord, id: string): boolean {
  const normalized = id.endsWith("/SKILL.md") ? id : `${id}/SKILL.md`;
  return skill.id === id || skill.path === id || skill.path === normalized || skill.relPath === id || skill.relPath === normalized;
}

export async function readSkill(
  root: string,
  id: string,
  maxBytes = DEFAULT_READ_BYTES,
  opts: SkillReadOptions = {},
): Promise<SkillDocument | null> {
  const skills = await discoverSkillRecords(root, { ...opts, limit: MAX_SKILL_FILES });
  const summary = skills.find((skill) => skillMatchesId(skill, id));
  if (summary === undefined) return null;
  const abs = confinePath(summary.root, summary.relPath);
  const capped = Math.max(1, Math.min(maxBytes, 512 * 1024));
  const buffer = await readPrefix(abs, capped);
  const content = buffer.toString("utf8");
  return { ...publicSkill(summary), content, truncated: summary.bytes > capped };
}
