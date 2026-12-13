import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { runWorkflow } from "../../../shared/host/runner.ts";
import { ScriptedExecutor } from "../../../shared/host/executors.ts";
import workflow from "../src/workflow.ts";
import { policy } from "../src/policy.ts";

test("reuse both totals and bind the revised balance after interruption", async t => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const runsDir = await mkdtemp(join(tmpdir(), "shipment-"));
  t.after(() => rm(runsDir, { recursive: true, force: true }));
  const trace = JSON.parse(await readFile(join(root, "fixtures/recorded.trace.json"), "utf8"));
  trace.steps.review.unshift({ fail: "interrupt" });
  const executor = new ScriptedExecutor(trace, root);
  const options = { root, runsDir, workflow, policy, executor, bindings: { shipping: "sage", receiving: "sage", audit: "sage" } };
  const first = await runWorkflow(options);
  assert.equal(first.status, "interrupted");
  const last = await runWorkflow({ ...options, resume: first.runId });
  assert.equal(last.status, "accepted");
  assert.equal(executor.maxInFlight, 2);
  assert.deepEqual(executor.calls.map(a => a.attemptId).sort(),
    ["arrival.a1", "balance.a1", "balance.a2", "dispatch.a1", "review.a1", "review.a2", "review.a3"]);
  const receipt = JSON.parse(await readFile(join(last.runDir, "receipt.json"), "utf8"));
  assert.equal(receipt.acceptance.reviewed, "balance.a2");
  assert.equal(receipt.acceptance.attemptId, "review.a3");
});
