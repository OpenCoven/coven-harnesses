import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runWorkflow } from "../../host/runner.ts";
import { ScriptedExecutor } from "../../host/executors.ts";
import workflow from "../../../starters/test-report/src/workflow.ts";
import { policy } from "../../../starters/test-report/src/policy.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

function scratch(t) {
  const home = mkdtempSync(join(tmpdir(), "qualification-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

function command(home, args, code = 0, cwd = root) {
  const result = spawnSync(process.execPath, ["shared/qualify.mjs", ...args, "--json"], {
    cwd, encoding: "utf8", env: { TMPDIR: home, HOME: home, PATH: home, COVEN_HOME: home },
  });
  assert.equal(result.status, code, result.stderr + result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, code === 0);
  const outcomes = [report.live ? "live-verified" : "offline-pass", "refused", "incomplete"];
  assert.equal(report.outcome, outcomes[code]);
  if (code) assert.ok(report.reason);
  return report;
}

function snapshot(dir) {
  return readdirSync(dir, { recursive: true }).sort().map(name => {
    const file = join(dir, name);
    const stat = statSync(file);
    return [name, stat.mtimeMs, stat.isFile() && readFileSync(file)];
  });
}

function inspect(home, dir, code = 0, starter = "test-report") {
  const before = snapshot(dir);
  const report = command(home, [starter, "--run-dir", dir], code);
  assert.deepEqual(snapshot(dir), before);
  return report;
}

function editJournal(dir, edit) {
  const path = join(dir, "events.jsonl");
  const events = readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line));
  edit(events);
  writeFileSync(path, events.map(e => JSON.stringify(e)).join("\n") + "\n");
}

test("standalone report works without Coven and inspects without launching the builder", t => {
  const home = scratch(t);
  const cwd = join(home, "project");
  const create = spawnSync(process.execPath, ["harness.mjs", "create", "test-report", cwd], { cwd: root });
  assert.equal(create.status, 0, create.stderr.toString());
  const run = command(home, ["test-report"], 0, cwd);
  assert.equal(run.accepted.artifact, "report.json");
  writeFileSync(join(cwd, "harness.mjs"), "throw Error('unexpected launch')");
  assert.deepEqual(command(home, ["test-report", "--run-dir", run.runDir], 0, cwd), run);
});

test("article revisions, grouped inputs, policy evidence and input exports", t => {
  const home = scratch(t);
  const run = command(home, ["article-harness"]);
  assert.equal(run.accepted.attemptId, "draft.a2");
  assert.equal(run.review.attemptId, "review.a2");
  assert.deepEqual(Object.keys(run.exports).sort(), ["claims.json", "draft.md"]);
  for (const file of ["claims.json", "brief.md"]) {
    const path = join(run.runDir, file);
    const body = readFileSync(path);
    writeFileSync(path, "changed");
    assert.match(inspect(home, run.runDir, 1, "article-harness").reason, new RegExp(file));
    writeFileSync(path, body);
  }
});

test("reject contradictory or incomplete evidence without repair", t => {
  const home = scratch(t);
  const { runDir } = command(home, ["test-report"]);
  const journal = readFileSync(join(runDir, "events.jsonl"));
  for (const [edit, code, reason] of [
    [events => events.splice(1, 0, { type: "run.cancelled" }), 1, /Conflicting/],
    [events => events.pop(), 2, /Missing run.accepted/],
    [events => events.push(events.at(-1)), 1, /Duplicate/],
    [events => events[0].runId = "other", 1, /run ID/],
    [events => events[0].workflowDigest = "other", 1, /workflow/],
    [events => events.at(-2).reviewed = "other", 1, /Review target/],
    [events => events.at(-1).files["receipt.json"] = "other", 1, /file digests/],
    [events => events[3].read["summarize.output"] = "other", 1, /read digests/],
  ]) {
    editJournal(runDir, edit);
    assert.match(inspect(home, runDir, code).reason, reason);
    writeFileSync(join(runDir, "events.jsonl"), journal);
  }
  for (const file of ["inputs/results.json", "attempts/verify.a1.out", "report.json"]) {
    const path = join(runDir, file);
    const body = readFileSync(path);
    writeFileSync(path, "changed");
    assert.match(inspect(home, runDir, 1).reason, /digest|exported bytes/);
    writeFileSync(path, body);
  }
});

// Use the real host for journal, replay and receipt construction. Only the executor and ledger are synthetic.
async function liveFixture(home, harness = "claude-text", preflight, provider = id => "provider-" + id) {
  const domain = join(root, "starters/test-report");
  const scripted = await ScriptedExecutor.fromFile(join(domain, "fixtures/recorded.trace.json"), domain);
  const sessions = [];
  const executor = {
    name: "coven:" + harness, preflight,
    async execute(a, signal) {
      const id = "ledger-" + a.attemptId;
      sessions.push({ id, harness, familiar_id: a.familiar, status: "completed", exit_code: 0,
        labels: ["harness:" + a.workflow, "run:" + a.runId, "attempt:" + a.attemptId] });
      return { text: await scripted.execute(a, signal), sessionId: id,
        nativeRuntime: preflight && { version: "2.1.346", model: "claude-opus-5-5" },
        backendSessionId: harness === "copilot-text" ? provider(a.attemptId) : undefined };
    },
  };
  const options = { root: domain, workflow, policy, executor, bindings: { "test-reporting": "sage" }, runsDir: home };
  const { runDir, runId } = await runWorkflow(options);
  writeFileSync(join(home, "coven.sqlite3"), "");
  writeFileSync(join(home, "coven"), `#!/bin/sh
[ "$COVEN_HOME" != "$HOME" ] || exit 8
echo "$@" >> "$HOME/calls"
[ "$*" = "sessions --all --json" ] || exit 9
/bin/cat "$HOME/rows"
`, { mode: 0o700 });
  function save() { writeFileSync(join(home, "rows"), JSON.stringify({ sessions })); }
  save();
  return { runDir, runId, sessions, save, options };
}

test("Claude receipt without provider ID, unavailable ledger and contradictory sessions", async t => {
  const home = scratch(t);
  const { runDir, sessions, save } = await liveFixture(home);
  const historical = inspect(home, runDir);
  assert.equal(historical.preflight, null);
  assert.equal(historical.sessions.length, 2);
  const first = sessions[0];
  for (const [change, code] of [
    [{ id: "unrelated" }, 2], [{ familiar_id: "other" }, 1], [{ exit_code: 1 }, 1],
    [{ status: "running" }, 1], [{ labels: first.labels.slice(1) }, 1],
    [{ labels: [...first.labels, "run:other"] }, 1],
    [{ labels: [...first.labels.slice(0, 2), "attempt:wrong"] }, 1],
  ]) {
    sessions[0] = { ...first, ...change };
    save();
    assert.match(inspect(home, runDir, code).reason, /session|ledger/);
  }
  rmSync(join(home, "coven"));
  assert.match(inspect(home, runDir, 2).reason, /Cannot read coven sessions/);
  assert.deepEqual(new Set(readFileSync(join(home, "calls"), "utf8").trim().split("\n")), new Set(["sessions --all --json"]));
});

test("interrupted Copilot review stays visible after successful replacement", async t => {
  const home = scratch(t);
  const { runDir, runId, sessions, save, options } = await liveFixture(home, "copilot-text");
  editJournal(runDir, events => events.splice(4));
  for (const name of ["report.json", "receipt.json", "attempts/verify.a1.out"]) rmSync(join(runDir, name));
  Object.assign(sessions[1], { status: "running", exit_code: null });
  save();
  const interrupted = inspect(home, runDir, 2);
  assert.equal(interrupted.interruptedSessions[0].sessions[0].status, "running");
  await runWorkflow({ ...options, resume: runId });
  save();
  const report = inspect(home, runDir);
  assert.equal(report.review.attemptId, "verify.a2");
  assert.equal(report.interruptedSessions[0].status, "abandoned");
  assert.equal(report.interruptedSessions[0].sessions[0].id, "ledger-verify.a1");
  assert.equal(report.sessions[1].sessionId, "ledger-verify.a2");
  assert.equal(report.sessions[1].backendSessionId, "provider-verify.a2");
});


test("host cancellation and refusal stay distinct, even without a receipt", async t => {
  const home = scratch(t);
  const domain = join(root, "starters/test-report");
  const options = { root: domain, workflow, policy, runsDir: home, bindings: { "test-reporting": "sage" },
    executor: new ScriptedExecutor({ steps: {
      summarize: [{ output: [] }], verify: [{ output: { decision: "accept", findings: [] } }],
    } }, domain) };
  const cancelled = await runWorkflow({ ...options, signal: AbortSignal.abort() });
  assert.equal(inspect(home, cancelled.runDir, 2).status, "cancelled");
  const refused = await runWorkflow(options);
  assert.match(inspect(home, refused.runDir, 1).reason, /acceptance refused/);
});

test("a second decision after a precommit crash can lead to just one acceptance", t => {
  const home = scratch(t);
  const { runDir } = command(home, ["test-report"]);
  editJournal(runDir, events => events.splice(-1, 0, { type: "run.resumed" }, events.at(-2)));
  assert.equal(inspect(home, runDir).status, "accepted");
});

test("runtime evidence is required throughout a qualified run and survives resume", async t => {
  const home = scratch(t);
  const preflight = {
    profile: "claude-text", coven: "coven v0.5.3 (engine coven-code 0.9.4, pinned 0.9.3)",
    backend: "2.1.346 (Claude Code)", manifestSha256: "a181d8e4710ce2f95470c786b8e0682dc8a762ea9ec6b7a238a7eb7814f51315",
  };
  const { runDir, runId, options, save, sessions } = await liveFixture(home, preflight.profile, preflight);
  assert.deepEqual(inspect(home, runDir).preflight, preflight);
  const path = join(runDir, "events.jsonl");
  const journal = readFileSync(path);
  for (const edit of [
    events => delete events[0].preflight,
    events => delete events[0].runtimeDigest,
    events => events[0].preflight.coven += " changed",
    events => delete events[2].nativeRuntime,
    events => events[2].nativeRuntime.version = "2.1.345",
    events => events[2].nativeRuntime.model = "changed",
  ]) {
    editJournal(runDir, edit);
    assert.match(inspect(home, runDir, 1).reason, /runtime|attempts/i);
    writeFileSync(path, journal);
  }
  editJournal(runDir, events => events.splice(4));
  for (const name of ["report.json", "receipt.json", "attempts/verify.a1.out"]) rmSync(join(runDir, name));
  Object.assign(sessions[1], { status: "running", exit_code: null });
  const before = snapshot(runDir);
  const other = { ...preflight, coven: "coven v0.5.2", backend: "2.1.345 (Claude Code)" };
  await assert.rejects(runWorkflow({ ...options, resume: runId, executor: { ...options.executor, preflight: other } }), /Runtime changed/);
  assert.deepEqual(snapshot(runDir), before);
  assert.equal(sessions.length, 2);
  await runWorkflow({ ...options, resume: runId });
  save();
  const report = inspect(home, runDir);
  assert.deepEqual(report.preflight, preflight);
  assert.equal(report.review.attemptId, "verify.a2");
  assert.equal(report.attempts[0].nativeRuntime.version, "2.1.346");
});

test("a Copilot provider identity cannot be reused across completed attempts", async t => {
  const home = scratch(t);
  const { runDir } = await liveFixture(home, "copilot-text", undefined, () => "repeated");
  assert.match(inspect(home, runDir, 1).reason, /distinct Copilot/);
});

test("inspection of a closed WAL ledger cannot create SQLite sidecars", async t => {
  const home = scratch(t);
  const { runDir } = await liveFixture(home);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(home, "coven.sqlite3"));
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE sentinel(value);");
  db.close();
  const files = () => readdirSync(home).filter(f => f.startsWith("coven.sqlite3")).sort();
  assert.deepEqual(files(), ["coven.sqlite3"]);
  inspect(home, runDir);
  assert.deepEqual(files(), ["coven.sqlite3"]);
});

test("a private ledger includes committed WAL frames and leaves the live index untouched", async t => {
  const home = scratch(t);
  const { runDir } = await liveFixture(home);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(home, "coven.sqlite3"));
  t.after(() => db.close());
  db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE sentinel(value); INSERT INTO sentinel VALUES(42);");
  writeFileSync(join(home, "coven"), `#!${process.execPath}
const db = new (require("node:sqlite").DatabaseSync)(process.env.COVEN_HOME + "/coven.sqlite3");
if (db.prepare("SELECT value FROM sentinel").get().value !== 42) process.exit(1);
db.close();
console.log(require("node:fs").readFileSync(process.env.HOME + "/rows", "utf8"));
`);
  const files = () => snapshot(home).filter(([name]) => name.startsWith("coven.sqlite3"));
  const before = files();
  assert.ok(before.some(([name]) => name.endsWith("-wal")));
  inspect(home, runDir);
  assert.deepEqual(files(), before);
});

test("inspection refuses a pending rollback journal", async t => {
  const home = scratch(t);
  const { runDir } = await liveFixture(home);
  writeFileSync(join(home, "coven.sqlite3-journal"), "pending");
  assert.match(inspect(home, runDir, 2).reason, /Rollback journal/);
});
