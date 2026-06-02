import { checkFileSize, reportChecks } from "./lib/checks";

process.exit(reportChecks([checkFileSize()]) === 0 ? 0 : 1);
