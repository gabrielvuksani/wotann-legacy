import { checkCorePurity, reportChecks } from "./lib/checks";

process.exit(reportChecks([checkCorePurity()]) === 0 ? 0 : 1);
