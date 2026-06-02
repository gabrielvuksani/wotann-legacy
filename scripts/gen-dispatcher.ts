import { writeFileSync } from "node:fs";
import { DISPATCHER_FILE, methodFiles, renderDispatcher } from "./lib/dispatcher";

writeFileSync(DISPATCHER_FILE, renderDispatcher(), "utf8");
console.log(`generated dispatcher with ${methodFiles().length} method(s) -> ${DISPATCHER_FILE}`);
