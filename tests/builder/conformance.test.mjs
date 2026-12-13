import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, renameSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("a derived workflow checks evidence offline and distinguishes failure from missing inputs", t => {
  const home = mkdtempSync(join(tmpdir(), "copy Ω "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, "project");
  const created = spawnSync(process.execPath, ["harness.mjs", "create", "test-report", cwd, "--name", "reports"]);
  assert.equal(created.status, 0, created.stderr.toString());
  const root = join(cwd, "starters/reports");
  const env = { HOME: home, TMPDIR: home, PATH: home, COVEN_HOME: join(home, "operator") };
  function check(code, ...args) {
    const p = spawnSync(process.execPath, ["shared/conformance.mjs", "reports", "--json", ...args], { cwd, env, encoding: "utf8" });
    assert.equal(p.status, code, p.stderr + p.stdout);
    const result = JSON.parse(p.stdout);
    assert.equal(result.ok, code === 0);
    return result;
  }
  const report = check(0);
  for (const name of ["inspection", "resume", "corruption", "domain-refusal"]) {
    assert.equal(report.checks.find(c => c.name === name)?.status, "passed");
  }
  assert.equal(existsSync(join(root, "runs")), false);
  assert.equal(existsSync(env.COVEN_HOME), false);
  assert.match(check(1, "--executor", "coven").firstFailure, /Usage/);
  const success = join(root, "fixtures/recorded.trace.json");
  const recorded = JSON.parse(readFileSync(success));
  writeFileSync(success, JSON.stringify({ steps: { ...recorded.steps, obsolete: [] } }));
  assert.match(check(1).firstFailure, /obsolete/);
  writeFileSync(success, JSON.stringify(recorded));
  const file = join(root, "src/workflow.ts");
  const original = readFileSync(file, "utf8");
  for (const [from, to, reason] of [
    ["concurrency: 1", "concurrency: 0", /positive/],
    ['"summarize.output"', '"results"', /never saw/],
    ['reads: ["results"]', 'reads: ["verify.output"]', /unsatisfiable/],
  ]) {
    writeFileSync(file, original.replace(from, to));
    assert.match(check(1).firstFailure, reason);
  }
  writeFileSync(file, original);
  const trace = join(root, "fixtures/refusal.trace.json");
  writeFileSync(trace, readFileSync(join(root, "fixtures/recorded.trace.json")));
  assert.match(check(1).firstFailure, /refusal/);
  rmSync(trace);
  assert.equal(check(0).checks.at(-1).status, "inapplicable");
  renameSync(join(root, "results.json"), join(root, "missing"));
  assert.match(check(2).firstFailure, /results.json/);
  const source = join(root, "src/workflow.ts");
  writeFileSync(source, readFileSync(source, "utf8").replace("name: \"reports\"", "name: \"other\""));
  assert.match(check(1).firstFailure, /identity/);
});
