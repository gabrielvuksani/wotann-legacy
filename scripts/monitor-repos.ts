import {
  TRACKED_UPSTREAM_REPOS,
  fetchTrackedRepoRows,
  isMonitorFailure,
  renderRepoMonitorMarkdown,
} from "../src/upstreams/repo-monitor";

const args = new Set(process.argv.slice(2));
const rows = await fetchTrackedRepoRows(TRACKED_UPSTREAM_REPOS, {
  token: process.env["GITHUB_TOKEN"],
});

if (args.has("--json")) {
  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), repos: rows }, null, 2));
} else {
  process.stdout.write(renderRepoMonitorMarkdown(rows, new Date()));
}

if (rows.some(isMonitorFailure)) process.exit(1);
