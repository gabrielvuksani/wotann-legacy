import { checkDecisionLock, reportChecks } from "./lib/checks";

process.exit(reportChecks([checkDecisionLock()]) === 0 ? 0 : 1);
