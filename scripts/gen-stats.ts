import { writeFileSync } from "node:fs";
import { GENERATED_STATS_FILE, generatedStats, renderGeneratedStats } from "./lib/generated-stats";

const stats = generatedStats();
writeFileSync(GENERATED_STATS_FILE, renderGeneratedStats(), "utf8");
console.log(
  `generated stats: protocol ${stats.engineProtocol}, ${stats.rpcMethods.length} RPC method(s), ${stats.tools.length} tool(s) -> ${GENERATED_STATS_FILE}`,
);
