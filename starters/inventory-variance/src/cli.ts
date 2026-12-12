import { starterCLI } from "../../../shared/cli.ts";
import workflow from "./workflow.ts";
import { policy } from "./policy.ts";

await starterCLI(new URL("../", import.meta.url), workflow, policy, async () => "recorded.trace.json");
