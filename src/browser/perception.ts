/** A node from CDP `Accessibility.getFullAXTree` (only the fields we use). */
export interface AxNode {
  readonly nodeId: string;
  readonly role?: { readonly value?: string };
  readonly name?: { readonly value?: string };
  readonly childIds?: readonly string[];
  readonly ignored?: boolean;
  /** The backing DOM node - present for real elements; needed to click/type. */
  readonly backendDOMNodeId?: number;
}

export interface TargetCandidate {
  readonly role: string;
  readonly name: string;
}

/**
 * Find the accessibility node a model is targeting by its role + accessible name (as
 * it appeared in the snapshot). Pure. Only nodes with a real `backendDOMNodeId` are
 * candidates (they can actually be clicked/typed). Role must match (case-insensitive)
 * when given; name matches exactly first, then by substring - both case-insensitive.
 * Returns the first match in tree order, or null.
 */
export function findTarget(nodes: readonly AxNode[], role: string, name: string): AxNode | null {
  const wantRole = role.trim().toLowerCase();
  const wantName = name.trim().toLowerCase();
  const candidates = nodes.filter(
    (n) =>
      n.backendDOMNodeId !== undefined &&
      n.ignored !== true &&
      (wantRole === "" || (n.role?.value ?? "").toLowerCase() === wantRole),
  );
  const exact = candidates.find((n) => (n.name?.value ?? "").trim().toLowerCase() === wantName);
  if (exact !== undefined) return exact;
  return candidates.find((n) => (n.name?.value ?? "").toLowerCase().includes(wantName)) ?? null;
}

function words(value: string): readonly string[] {
  return value.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function tokenOverlapScore(a: string, b: string): number {
  const left = new Set(words(a));
  const right = new Set(words(b));
  if (left.size === 0 || right.size === 0) return 0;
  let overlap = 0;
  for (const token of left) {
    if (right.has(token)) overlap += 1;
  }
  return overlap / Math.max(left.size, right.size);
}

function candidateScore(input: {
  readonly role: string;
  readonly name: string;
  readonly wantedRole: string;
  readonly wantedName: string;
}): number {
  const role = input.role.trim().toLowerCase();
  const name = input.name.trim().toLowerCase();
  const wantedRole = input.wantedRole.trim().toLowerCase();
  const wantedName = input.wantedName.trim().toLowerCase();

  let score = 0;
  if (wantedRole.length === 0) score += 1;
  else if (role === wantedRole) score += 6;
  else if (role.includes(wantedRole) || wantedRole.includes(role)) score += 2;

  if (wantedName.length === 0) return score;
  if (name === wantedName) score += 10;
  else if (name.includes(wantedName) || wantedName.includes(name)) score += 7;
  else score += tokenOverlapScore(name, wantedName) * 5;

  return score;
}

/**
 * Return nearby role/name targets when an action misses. This turns a dead-end
 * "could not find" into a self-correction hint without another page extraction.
 */
export function targetCandidates(
  nodes: readonly AxNode[],
  role: string,
  name: string,
  limit = 6,
): readonly TargetCandidate[] {
  const scored = nodes
    .map((node, order) => {
      const candidateRole = (node.role?.value ?? "").trim();
      const candidateName = (node.name?.value ?? "").trim();
      if (
        node.backendDOMNodeId === undefined ||
        node.ignored === true ||
        candidateRole.length === 0 ||
        candidateName.length === 0 ||
        NOISE_ROLES.has(candidateRole)
      ) {
        return null;
      }
      return {
        role: candidateRole,
        name: candidateName,
        score: candidateScore({ role: candidateRole, name: candidateName, wantedRole: role, wantedName: name }),
        order,
      };
    })
    .filter((candidate): candidate is TargetCandidate & { readonly score: number; readonly order: number } => candidate !== null)
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order);

  const out: TargetCandidate[] = [];
  const seen = new Set<string>();
  for (const candidate of scored) {
    const key = `${candidate.role.toLowerCase()}\u0000${candidate.name.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ role: candidate.role, name: candidate.name });
    if (out.length >= limit) break;
  }
  return out;
}

function quoteCandidate(candidate: TargetCandidate): string {
  const clipped = candidate.name.length > 80 ? `${candidate.name.slice(0, 77)}...` : candidate.name;
  return `${candidate.role} "${clipped}"`;
}

export class BrowserTargetNotFoundError extends Error {
  readonly toolData: { readonly target: TargetCandidate; readonly candidates: readonly TargetCandidate[] };

  constructor(target: TargetCandidate, candidates: readonly TargetCandidate[]) {
    const hint =
      candidates.length > 0
        ? ` Closest visible targets: ${candidates.map(quoteCandidate).join("; ")}. Use one of those role/name pairs, or run browse_extract if the page changed.`
        : "";
    super(`could not find a ${target.role || "element"} named "${target.name}" on the page.${hint}`);
    this.name = "BrowserTargetNotFoundError";
    this.toolData = { target, candidates };
  }
}

/** The center (x, y) of a CDP box-model `content` quad [x1,y1,x2,y2,x3,y3,x4,y4]. */
export function boxCenter(quad: readonly number[]): { readonly x: number; readonly y: number } {
  return {
    x: ((quad[0] ?? 0) + (quad[2] ?? 0) + (quad[4] ?? 0) + (quad[6] ?? 0)) / 4,
    y: ((quad[1] ?? 0) + (quad[3] ?? 0) + (quad[5] ?? 0) + (quad[7] ?? 0)) / 4,
  };
}

// Roles that carry no structural signal on their own - their text is captured by the
// accessible name of their parent (a button's "Click me", a heading's "Hello").
const NOISE_ROLES: ReadonlySet<string> = new Set([
  "StaticText",
  "InlineTextBox",
  "none",
  "presentation",
  "generic",
  "GenericContainer",
]);

const MAX_LINES = 400; // bound the snapshot so a huge page can't blow the context

/**
 * Format an accessibility tree into a compact, hierarchical "role + name" outline -
 * the token-light perception format every serious 2026 browser agent converged on.
 * Pure: nodes in, text out. Noise roles are skipped; depth only increases for kept
 * nodes, so the indentation reflects meaningful structure, not DOM nesting.
 */
export function formatAxTree(nodes: readonly AxNode[]): string {
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const root = nodes.find((n) => n.role?.value === "RootWebArea") ?? nodes[0];
  if (root === undefined) return "";

  const lines: string[] = [];
  const seen = new Set<string>(); // guard against cyclic/duplicate childId references

  const walk = (node: AxNode, depth: number): void => {
    if (seen.has(node.nodeId) || lines.length >= MAX_LINES) return;
    seen.add(node.nodeId);

    const role = node.role?.value;
    const name = node.name?.value;
    let childDepth = depth;
    if (role !== undefined && node.ignored !== true && !NOISE_ROLES.has(role)) {
      lines.push(`${"  ".repeat(depth)}- ${role}${name ? ` "${name}"` : ""}`);
      childDepth = depth + 1;
    }
    for (const childId of node.childIds ?? []) {
      const child = byId.get(childId);
      if (child !== undefined) walk(child, childDepth);
    }
  };

  walk(root, 0);
  if (lines.length >= MAX_LINES) lines.push("  ...(outline truncated)");
  return lines.join("\n");
}

/**
 * Combine the main page's outline with the outlines of its child frames into one
 * perception block. Cross-origin iframes render out-of-process, so their accessibility
 * trees come from separate CDP sessions; each is appended under an `[iframe N]` marker
 * (indented) so the model can see - and target by role+name - elements inside frames.
 * Pure: strings in, string out. Empty frame outlines are dropped.
 */
export function stitchOutline(main: string, frames: readonly string[]): string {
  const kept = frames.filter((f) => f.trim().length > 0);
  if (kept.length === 0) return main;
  const blocks = kept.map((frame, i) => {
    const indented = frame
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n");
    return `- [iframe ${i + 1}]\n${indented}`;
  });
  return [main, ...blocks].join("\n");
}
