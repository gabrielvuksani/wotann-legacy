import { checkDispatcher, reportChecks } from "./lib/checks";

process.exit(reportChecks([checkDispatcher()]) === 0 ? 0 : 1);
