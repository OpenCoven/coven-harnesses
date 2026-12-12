import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ScriptedExecutor, type Trace } from "../../../shared/host/executors.ts";
import { runWorkflow } from "../../../shared/host/runner.ts";
import { policy } from "../src/policy.ts";
import workflow from "../src/workflow.ts";

test("a recorded approval cannot export an incorrect variance or receipt", async t => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const runsDir = await mkdtemp(join(tmpdir(), "inventory-refusal-"));
  t.after(() => rm(runsDir, { recursive: true, force: true }));
  const trace: Trace = JSON.parse(await readFile(join(root, "fixtures/recorded.trace.json"), "utf8"));
  trace.steps.reconcile[0].output = [
    { sku: "B", variance: 3 }, { sku: "C", variance: 2 }, { sku: "D", variance: 4 },
  ];
  const result = await runWorkflow({
    root, runsDir, workflow, policy,
    bindings: { "inventory-reconciliation": "sage" },
    executor: new ScriptedExecutor(trace, root),
  });

  assert.equal(result.status, "needs-operator");
  assert.match(result.reason ?? "", /acceptance refused: SKU B must have variance -3/);
  const review = await readFile(join(result.runDir, "attempts", "review.a1.out"), "utf8");
  assert.equal(JSON.parse(review).decision, "accept");
  for (const file of ["variance.json", "receipt.json"]) {
    await assert.rejects(readFile(join(result.runDir, file)), { code: "ENOENT" });
  }
});
