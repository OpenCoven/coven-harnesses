import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { supervisor, verifyRecovery } from "../process.mjs";

test("timeouts terminate only owned groups and settled handles cannot signal", async () => {
  const { launch } = supervisor({}, process.cwd(), () => {});
  const child = launch(process.execPath, ["-e", "setInterval(()=>{},1000)"], 100);
  assert.equal((await child.done).failure, "timeout");
  assert.equal(child.signal("SIGKILL"), false);
});

test("offline CLI fixture covers consent, refusal, interruption, reconciliation and first failure", t => {
  const dir = mkdtempSync(join(tmpdir(), "live-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, "out");
  const args = ["shared/live.mjs", "test-report", "--profile", "claude-text", "--bindings",
    "starters/test-report/coven.bindings.json", "--state", dir, "--evidence", out, "--scenario", "refusal"];
  const run = (...extra) => spawnSync(process.execPath, [...args, ...extra], {
    cwd: new URL("../../../", import.meta.url), env: { PATH: dir, HOME: dir }, encoding: "utf8", timeout: 90000,
  });
  assert.equal(run().status, 1);
  assert(!existsSync(out));
  for (const name of ["config.toml", "familiars.toml"]) writeFileSync(join(dir, name), "# fixture");
  writeFileSync(join(dir, "familiars.toml"), '[[familiar]]\nid="sage"\ndisplay_name="Sage"\n');
  const script = body => "#!" + process.execPath + "\n" + body;
  writeFileSync(join(dir, "claude"), script('console.log("2.1.345 (Claude Code)")'), {mode: 0o700});
  const fixture = readFileSync(new URL("./native.cjs", import.meta.url), "utf8");
  writeFileSync(join(dir, "coven"), script(fixture), { mode: 0o700 });
  const attempt = run("--live");
  const report = JSON.parse(attempt.stdout);
  if (report.home?.startsWith("/tmp/coven-live-")) t.after(() => rmSync(report.home, {recursive:true,force:true}));
  assert.equal(attempt.status, 0, attempt.stdout);
  assert.equal(report.results.refusal.altered.code, "read-only-unverified");
  const path = join(out, "summary.json");
  const original = readFileSync(path);
  assert.equal(run("--live").status, 1);
  assert.deepEqual(readFileSync(path), original);

  const recovery = join(dir, "recovery");
  args[args.indexOf(out)] = recovery;
  args[args.indexOf("refusal")] = "reconcile";
  const trial = run("--live");
  assert.ifError(trial.error);
  assert.equal(trial.status, 0, trial.stdout + trial.stderr);
  const verified = JSON.parse(trial.stdout);
  assert.match(verified.home, /^\/tmp\/coven-live-[a-z0-9]+$/i);
  t.after(() => rmSync(verified.home, {recursive:true,force:true}));
  const result = verified.results.reconcile;
  assert.equal(result.receipt.review.attemptId, "verify.a2");
  assert.equal(result.receipt.accepted.attemptId, "summarize.a1");
  assert.equal(result.observations.at(-1).original, "orphaned");
  assert.equal(result.controlExit, 0);
  assert.equal(verified.finalSessions.length, 4);

  // A failed preview still leaves the first refusal available for inspection.
  writeFileSync(join(dir, "claude"), script('console.log("2.1.347 (Claude Code)")'));
  const failed = join(dir, "failed");
  args[args.indexOf(recovery)] = failed;
  const refusal = run("--live");
  assert.equal(refusal.status, 1);
  const saved = JSON.parse(readFileSync(join(failed, "summary.json")));
  if (saved.home?.startsWith("/tmp/coven-live-")) t.after(() => rmSync(saved.home, {recursive:true,force:true}));
  assert.match(JSON.stringify(saved.runtime), /2.1.347/);
  assert.equal(saved.commands.at(-1).code, 1);
  assert.deepEqual(saved.results, {});
});

test("a late completion cannot conceal a false orphan during startup", () => {
  const phases = ["before", "after signal", "after resume", "vacuum", "startup", "status", "released"];
  const rows = phases.map((phase, index) => ({
    phase, state: index === 6 ? null : "T", original: index < 4 ? "running" : "orphaned",
    controlExit: index === 6 ? 0 : null, control: index === 6 ? "completed" : "running", alive: index !== 6,
  }));
  verifyRecovery(rows, 0);
  assert.throws(() => verifyRecovery(rows.slice(1), 0), /incomplete/);
  assert.throws(() => verifyRecovery(rows, 1), /failed to complete/);
  rows[4].control = "orphaned";
  assert.throws(() => verifyRecovery(rows, 0), /lost ownership/);
  rows[4].control = "running";
  rows[4].controlExit = 0;
  assert.throws(() => verifyRecovery(rows, 0), /exit/);
  rows[4].controlExit = null;
  rows[5].originalExit = 0;
  assert.throws(() => verifyRecovery(rows, 0), /exit/);
  rows[5].originalExit = null;
  rows[4].original = "running";
  assert.throws(() => verifyRecovery(rows, 0), /unresolved/);
});
