export type UpstreamArea = "desktop-cu" | "browser-use" | "ambient-memory" | "windows";

export interface TrackedRepo {
  readonly repo: string;
  readonly area: UpstreamArea;
  readonly reason: string;
  readonly tasks: readonly string[];
  readonly watchFor: readonly string[];
}

export interface GithubRepoWire {
  readonly full_name?: unknown;
  readonly html_url?: unknown;
  readonly description?: unknown;
  readonly stargazers_count?: unknown;
  readonly pushed_at?: unknown;
  readonly updated_at?: unknown;
  readonly default_branch?: unknown;
  readonly archived?: unknown;
  readonly license?: { readonly spdx_id?: unknown; readonly name?: unknown } | null;
}

export interface MonitoredRepo {
  readonly repo: string;
  readonly url: string;
  readonly area: UpstreamArea;
  readonly reason: string;
  readonly tasks: readonly string[];
  readonly watchFor: readonly string[];
  readonly description: string;
  readonly stars: number;
  readonly pushedAt: string | null;
  readonly updatedAt: string | null;
  readonly defaultBranch: string;
  readonly archived: boolean;
  readonly license: string;
  readonly freshness: "hot" | "warm" | "stale" | "unknown";
  readonly daysSincePush: number | null;
}

export interface MonitorFailure {
  readonly repo: string;
  readonly area: UpstreamArea;
  readonly reason: string;
  readonly tasks: readonly string[];
  readonly watchFor: readonly string[];
  readonly error: string;
}

export type MonitorRow = MonitoredRepo | MonitorFailure;
export type FetchRepo = (url: string, init?: RequestInit) => Promise<Response>;

export const TRACKED_UPSTREAM_REPOS: readonly TrackedRepo[] = [
  {
    repo: "trycua/cua",
    area: "desktop-cu",
    reason: "Track focus-steal-free desktop control, sandboxing, cross-OS driver ideas, and CU benchmarks.",
    tasks: ["#46", "#116", "#117", "#120"],
    watchFor: ["macOS driver", "SkyLight or background control", "sandbox", "desktop benchmark"],
  },
  {
    repo: "bytedance/UI-TARS-desktop",
    area: "desktop-cu",
    reason: "Track multimodal desktop-agent UX, perception loops, and open UI-agent stack changes.",
    tasks: ["#109", "#113", "#116", "#120"],
    watchFor: ["desktop GUI agent", "vision grounding", "action loop", "local app control"],
  },
  {
    repo: "xlang-ai/OpenCUA",
    area: "desktop-cu",
    reason: "Track open computer-use agent foundations, datasets, benchmarks, and training/eval artifacts.",
    tasks: ["#81", "#113", "#116", "#120"],
    watchFor: ["benchmark", "agent data", "evaluation", "model checkpoints"],
  },
  {
    repo: "microsoft/UFO",
    area: "windows",
    reason: "Track Windows desktop-agent patterns before Wotann's Windows daemon target work.",
    tasks: ["#50", "#117", "#120"],
    watchFor: ["Windows UI automation", "app agent", "multi-app workflow", "OS integration"],
  },
  {
    repo: "BasedHardware/omi",
    area: "ambient-memory",
    reason: "Track ambient capture/life-recorder ideas relevant to safe total recall and pocket context.",
    tasks: ["#89", "#95", "#120", "#121"],
    watchFor: ["memory capture", "wearable context", "transcription", "privacy controls"],
  },
  {
    repo: "browser-use/browser-use",
    area: "browser-use",
    reason: "Track browser-agent interaction, extraction, verification, and browser-use differentiation.",
    tasks: ["#70", "#72", "#112", "#120"],
    watchFor: ["browser planning", "DOM extraction", "action verification", "agent API"],
  },
] as const;

export function githubRepoApiUrl(repo: string): string {
  return `https://api.github.com/repos/${repo}`;
}

export function monitorRepoFromGithub(tracked: TrackedRepo, wire: GithubRepoWire, now: Date): MonitoredRepo {
  const pushedAt = stringOrNull(wire.pushed_at);
  const updatedAt = stringOrNull(wire.updated_at);
  const daysSincePush = pushedAt === null ? null : daysSince(pushedAt, now);
  return {
    repo: typeof wire.full_name === "string" && wire.full_name !== "" ? wire.full_name : tracked.repo,
    url: typeof wire.html_url === "string" && wire.html_url !== "" ? wire.html_url : `https://github.com/${tracked.repo}`,
    area: tracked.area,
    reason: tracked.reason,
    tasks: tracked.tasks,
    watchFor: tracked.watchFor,
    description: typeof wire.description === "string" ? wire.description : "",
    stars: typeof wire.stargazers_count === "number" ? wire.stargazers_count : 0,
    pushedAt,
    updatedAt,
    defaultBranch: typeof wire.default_branch === "string" && wire.default_branch !== "" ? wire.default_branch : "main",
    archived: wire.archived === true,
    license: licenseLabel(wire.license),
    freshness: freshness(daysSincePush),
    daysSincePush,
  };
}

export function renderRepoMonitorMarkdown(rows: readonly MonitorRow[], now: Date): string {
  const ok = rows.filter(isMonitoredRepo).sort(compareRows);
  const failures = rows.filter(isMonitorFailure);
  const lines = [
    "# Upstream Repo Monitor",
    "",
    `Generated: ${now.toISOString()}`,
    "",
    "Tracked for #120: computer-use, browser-use, ambient-memory, and Windows-agent upstreams.",
    "",
  ];
  for (const row of ok) {
    const pushed = row.pushedAt ?? "unknown";
    const age = row.daysSincePush === null ? "unknown age" : `${row.daysSincePush}d since push`;
    lines.push(`## ${row.area} / ${row.repo}`);
    lines.push(`- URL: ${row.url}`);
    lines.push(`- Status: ${row.freshness}${row.archived ? " / archived" : ""}; pushed ${pushed} (${age})`);
    lines.push(`- Stars: ${row.stars.toLocaleString("en-US")} | Branch: ${row.defaultBranch} | License: ${row.license}`);
    if (row.description !== "") lines.push(`- Description: ${row.description}`);
    lines.push(`- Wotann tasks: ${row.tasks.join(", ")}`);
    lines.push(`- Watch for: ${row.watchFor.join("; ")}`);
    lines.push(`- Why: ${row.reason}`);
    lines.push("");
  }
  if (failures.length > 0) {
    lines.push("## Fetch Failures", "");
    for (const row of failures) {
      lines.push(`- ${row.repo}: ${row.error}`);
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export async function fetchTrackedRepoRows(
  tracked: readonly TrackedRepo[],
  opts: {
    readonly now?: Date;
    readonly token?: string;
    readonly fetchImpl?: FetchRepo;
  } = {},
): Promise<MonitorRow[]> {
  const now = opts.now ?? new Date();
  const fetchImpl: FetchRepo = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const rows = await Promise.all(
    tracked.map(async (repo) => {
      try {
        const response = await fetchImpl(githubRepoApiUrl(repo.repo), {
          headers: {
            accept: "application/vnd.github+json",
            ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
          },
        });
        if (!response.ok) return failure(repo, `GitHub returned HTTP ${response.status}`);
        return monitorRepoFromGithub(repo, (await response.json()) as GithubRepoWire, now);
      } catch (error) {
        return failure(repo, error instanceof Error ? error.message : String(error));
      }
    }),
  );
  return rows;
}

export function isMonitoredRepo(row: MonitorRow): row is MonitoredRepo {
  return "url" in row;
}

export function isMonitorFailure(row: MonitorRow): row is MonitorFailure {
  return "error" in row;
}

function failure(repo: TrackedRepo, error: string): MonitorFailure {
  return { repo: repo.repo, area: repo.area, reason: repo.reason, tasks: repo.tasks, watchFor: repo.watchFor, error };
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function licenseLabel(value: GithubRepoWire["license"]): string {
  if (value?.spdx_id && typeof value.spdx_id === "string" && value.spdx_id !== "NOASSERTION") return value.spdx_id;
  if (value?.name && typeof value.name === "string") return value.name;
  return "unknown";
}

function daysSince(fromIso: string, to: Date): number | null {
  const from = new Date(fromIso);
  if (Number.isNaN(from.getTime())) return null;
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}

function freshness(daysSincePush: number | null): MonitoredRepo["freshness"] {
  if (daysSincePush === null) return "unknown";
  if (daysSincePush <= 14) return "hot";
  if (daysSincePush <= 90) return "warm";
  return "stale";
}

function compareRows(a: MonitoredRepo, b: MonitoredRepo): number {
  return a.area.localeCompare(b.area) || (b.stars - a.stars) || a.repo.localeCompare(b.repo);
}
