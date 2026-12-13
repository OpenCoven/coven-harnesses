import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runWorkflow, parseJournal } from "../../shared/host/runner.ts";
import { ScriptedExecutor } from "../../shared/host/executors.ts";
import { inspectRun } from "../../shared/qualification/inspect.mjs";
import workflow from "../../starters/test-report/src/workflow.ts";
import { policy } from "../../starters/test-report/src/policy.ts";

const root = fileURLToPath(new URL("../../starters/test-report/", import.meta.url));
const fixture = JSON.parse(readFileSync(join(root, "fixtures/recorded.trace.json")));
function setup(t) {
  const runsDir = mkdtempSync(join(tmpdir(), "recovery Ω "));
  t.after(() => rmSync(runsDir, { recursive: true, force: true }));
  const options = { root, runsDir, workflow, policy, bindings: { "test-reporting": "sage" } };
  const start = (resume, executor = new ScriptedExecutor(fixture, root), signal) =>
    runWorkflow({ ...options, executor, resume, signal });
  return start;
}
const journal = run => join(run.runDir, "events.jsonl");
const events = run => parseJournal(readFileSync(journal(run), "utf8"));
function withheld(run, status) {
  assert.equal(run.status, status);
  assert.equal(events(run).at(-1).type, "run." + status);
  assert.equal(events(run).some(e => e.type === "run.accepted"), false);
  for (const name of ["receipt.json", "report.json"]) assert.ok(!existsSync(join(run.runDir, name)));
}

for (const step of ["summarize", "verify"]) {
  test("two interruptions during " + step + " then one durable acceptance", async t => {
    const run = setup(t);
    const trace = structuredClone(fixture);
    trace.steps[step] = [{ fail: "offline interruption" }];
    const fail = new ScriptedExecutor(trace, root);
    const first = await run(undefined, fail);
    withheld(first, "interrupted");
    const second = await run(first.runId, fail);
    withheld(second, "interrupted");
    const last = await run(first.runId);
    assert.equal(last.status, "accepted");
    assert.equal((await run(first.runId)).status, "accepted");
    const rows = events(last);
    assert.equal(rows.filter(e => e.type === "run.accepted").length, 1);
    assert.deepEqual(rows.filter(e => e.type === "attempt.failed").map(e => e.attemptId), [step + ".a1", step + ".a2"]);
    const report = { runDir: last.runDir };
    await inspectRun(report, workflow, policy);
    assert.equal(report.review.reviewed, step === "verify" ? "summarize.a1" : "summarize.a3");
    assert.equal(report.review.attemptId, step === "verify" ? "verify.a3" : "verify.a1");
  });
}

test("cancellation after producer completion withholds even an approving reviewer", async t => {
  const run = setup(t);
  const controller = new AbortController();
  const executor = new ScriptedExecutor(fixture, root);
  const execute = executor.execute.bind(executor);
  executor.execute = async (a, signal) => {
    const result = await execute(a, signal);
    if (a.step === "verify") controller.abort();
    return result;
  };
  const cancelled = await run(undefined, executor, controller.signal);
  withheld(cancelled, "cancelled");
  assert.ok(events(cancelled).some(e => e.type === "attempt.completed" && e.attemptId === "summarize.a1"));
  withheld(await run(cancelled.runId), "cancelled");
});

test("resume and inspection reject inconsistent acceptance histories without repair", async t => {
  const run = setup(t);
  const ok = await run();
  const rows = events(ok);
  for (const change of [
    log => log.at(-2).reviewed = "summarize.a0",
    log => log.splice(-2, 1),
    log => log.push(log.at(-1)),
    log => log.push({ type: "run.resumed" }),
    log => log.splice(-1, 0, { type: "run.cancelled" }),
    log => log.splice(2, 1),
  ]) {
    const log = structuredClone(rows);
    change(log);
    const raw = log.map(e => JSON.stringify(e)).join("\n") + "\n";
    writeFileSync(journal(ok), raw);
    await assert.rejects(inspectRun({ runDir: ok.runDir }, workflow, policy));
    await assert.rejects(run(ok.runId), /approval|history|manifest/, change.toString());
    assert.equal(readFileSync(journal(ok), "utf8"), raw);
  }
  writeFileSync(journal(ok), rows.map(e => JSON.stringify(e)).join("\n") + "\n");
  rmSync(join(ok.runDir, "report.json"));
  await assert.rejects(run(ok.runId), /report.json/);
  assert.ok(!existsSync(join(ok.runDir, "report.json")));
});
