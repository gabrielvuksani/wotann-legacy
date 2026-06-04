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
