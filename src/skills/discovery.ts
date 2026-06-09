import { open, readdir, stat } from "node:fs/promises";
import { basename, join, relative } from "node:path";

import { confinePath } from "../tools/guards/path-confinement";

export interface SkillSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly path: string;
  readonly bytes: number;
}

export interface SkillDocument extends SkillSummary {
  readonly content: string;
  readonly truncated: boolean;
}

const SEARCH_ROOTS = ["SKILL.md", "skills", ".wotann/skills", ".agent/skills"] as const;
const MAX_SKILL_FILES = 200;
const MAX_LIST_BYTES = 24 * 1024;
const DEFAULT_READ_BYTES = 96 * 1024;
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build"]);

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

async function maybeSkillFile(root: string, relPath: string): Promise<SkillSummary | null> {
  const abs = confinePath(root, relPath);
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
  const path = relative(confinePath(root, "."), abs);
  const id = idFromPath(path);
  const name = meta.name ?? firstHeading(text) ?? basename(id);
  const description = meta.description ?? firstParagraph(text) ?? "Local reusable workflow instructions.";
  return { id, name, description, path, bytes: info.size };
}

async function walkForSkillFiles(root: string, relDir: string, out: SkillSummary[]): Promise<void> {
  if (out.length >= MAX_SKILL_FILES) return;
  const absDir = confinePath(root, relDir);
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
      await walkForSkillFiles(root, relPath, out);
      continue;
    }
    if (entry.isFile() && entry.name === "SKILL.md") {
      const skill = await maybeSkillFile(root, relPath);
      if (skill !== null) out.push(skill);
    }
  }
}

export async function discoverSkills(
  root: string,
  opts: { readonly query?: string; readonly limit?: number } = {},
): Promise<readonly SkillSummary[]> {
  const found: SkillSummary[] = [];
  for (const relPath of SEARCH_ROOTS) {
    if (relPath.endsWith(".md")) {
      const skill = await maybeSkillFile(root, relPath);
      if (skill !== null) found.push(skill);
    } else {
      await walkForSkillFiles(root, relPath, found);
    }
  }
  const query = opts.query?.trim().toLowerCase();
  const filtered = query
    ? found.filter((skill) =>
        `${skill.id} ${skill.name} ${skill.description} ${skill.path}`.toLowerCase().includes(query),
      )
    : found;
  const limit = opts.limit ?? 25;
  return filtered
    .sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path))
    .slice(0, limit);
}

export async function readSkill(
  root: string,
  id: string,
  maxBytes = DEFAULT_READ_BYTES,
): Promise<SkillDocument | null> {
  const normalized = id.endsWith("/SKILL.md") ? id : `${id}/SKILL.md`;
  const skills = await discoverSkills(root, { limit: MAX_SKILL_FILES });
  const summary = skills.find((skill) => skill.id === id || skill.path === normalized || skill.path === id);
  if (summary === undefined) return null;
  const abs = confinePath(root, summary.path);
  const capped = Math.max(1, Math.min(maxBytes, 512 * 1024));
  const buffer = await readPrefix(abs, capped);
  const content = buffer.toString("utf8");
  return { ...summary, content, truncated: summary.bytes > capped };
}
