import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { ScriptedExecutor, type Trace } from "../../../shared/host/executors.ts";
import { runWorkflow } from "../../../shared/host/runner.ts";
import workflow from "../src/workflow.ts";
import { policy } from "../src/policy.ts";

test("a reviewer acceptance cannot export an incorrect report", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const trace: Trace = JSON.parse(await readFile(join(root, "fixtures/recorded.trace.json"), "utf8"));
  trace.steps.summarize[0].output = [{ id: "invented", outcome: "passed" }];
  const result = await runWorkflow({
    root, workflow, policy, bindings: {"test-reporting": "one-familiar"},
    runsDir: await mkdtemp(join(tmpdir(), "report-denial-")),
    executor: new ScriptedExecutor(trace, root),
  });
  assert.equal(result.status, "needs-operator");
  assert.match(result.reason ?? "", /unknown case invented/);
  await assert.rejects(readFile(join(result.runDir, "receipt.json")), {code:"ENOENT"});
  await assert.rejects(readFile(join(result.runDir, "report.json")), {code:"ENOENT"});
});
