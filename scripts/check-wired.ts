import { checkWired, reportChecks } from "./lib/checks";

process.exit(reportChecks([checkWired()]) === 0 ? 0 : 1);
