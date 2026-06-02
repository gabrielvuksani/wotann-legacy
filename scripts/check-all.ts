import { allChecks, reportChecks } from "./lib/checks";

process.exit(reportChecks(allChecks()) === 0 ? 0 : 1);
