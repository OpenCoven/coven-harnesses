// Use the real host and Coven subprocess protocol with a synthetic stream adapter.
// No production profile is selected or modified by this test.
import { fileURLToPath } from "node:url";
import { CovenExecutor } from "../../../shared/host/executors.ts";
import { runWorkflow } from "../../../shared/host/runner.ts";
import workflow from "../../../starters/test-report/src/workflow.ts";
import { policy } from "../../../starters/test-report/src/policy.ts";

const root = fileURLToPath(new URL("../../../starters/test-report/", import.meta.url));
const result = await runWorkflow({
  root, workflow, policy, bindings: { "test-reporting": "sage" },
  executor: new CovenExecutor({ harness: "recovery-fixture", cwd: root, requireTextOnly: true }),
  runsDir: process.argv[2], resume: process.argv[3],
});
console.log(JSON.stringify(result));
if (result.status !== "accepted") process.exitCode = 1;
