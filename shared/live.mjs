import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { observe, supervisor, verifyRecovery } from "./qualification/process.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
const report = { ok: false, node: process.version, platform: process.platform, commands: [], results: {} };
let persist = () => {};
process.umask(0o077);

async function main() {
  const { values: v, positionals } = parseArgs({ allowPositionals: true, options: {
    live: { type: "boolean" }, profile: { type: "string" }, bindings: { type: "string" },
    state: { type: "string" }, evidence: { type: "string" }, scenario: { type: "string" },
  } });
  const [starter] = positionals;
  const scenarios = ["refusal", "success", "cancel", "resume", "reconcile"];
  if (!v.live || positionals.length !== 1 || !/^[a-z0-9][a-z0-9-]*$/.test(starter) ||
      !["claude-text", "copilot-text"].includes(v.profile) || !v.bindings || !v.state ||
      !v.evidence || ![...scenarios, "all"].includes(v.scenario) || process.platform === "win32") {
    throw Error("Expected POSIX: node shared/live.mjs STARTER --live --profile PROFILE --bindings FILE --state TEMPLATE --evidence NEW_DIR --scenario refusal|success|cancel|resume|reconcile|all");
  }
  const { default: wf } = await import(new URL("../starters/" + starter + "/src/workflow.ts", import.meta.url));
  const reviews = Object.entries(wf.steps).filter(([, step]) => step.on?.accept);
  assert.equal(reviews.length, 1);
  const [[review, rule]] = reviews;
  const producer = rule.on.requestChanges.returnTo;
  const bindings = json(v.bindings);
  assert.equal(bindings.harness, v.profile);
  const out = resolve(v.evidence);
  mkdirSync(out);
  persist = () => {
    writeFileSync(join(out, "pending.json"), JSON.stringify(report, null, 2));
    renameSync(join(out, "pending.json"), join(out, "summary.json"));
  };
  const home = mkdtempSync("/tmp/coven-live-");
  Object.assign(report, { starter, home, profile: v.profile, evidence: out });
  persist();
  for (const file of ["familiars.toml", "config.toml"]) copyFileSync(join(v.state, file), join(home, file));
  const binding = join(out, "binding.json");
  writeFileSync(binding, JSON.stringify(bindings));
  const manifest = join(root, "shared/profiles", v.profile + ".json");
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("COVEN_")));
  Object.assign(env, { COVEN_HOME: home, COVEN_HARNESS_ADAPTER_MANIFEST: manifest });
  const { launch, stop } = supervisor(env, root, event => {
    report.commands.push(event);
    persist();
  });
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  async function call(bin, args, code = 0, cleanup = false) {
    const result = await launch(bin, args, 60000, cleanup).done;
    if (result.failure) throw Error(bin + " " + result.failure);
    assert.equal(result.code, code, args[0] + " failed: " + (result.failure ?? result.code));
    return result.stdout;
  }
  const cli = (...args) => call("coven", args);
  const ledger = async () => JSON.parse(await cli("sessions", "--all", "--json")).sessions;
  const args = (command, file = binding) => ["harness.mjs", command, starter, "--json", "--executor", "coven", "--bindings", file];
  const node = process.execPath;
  report.coven = (await cli("--version")).trim();
  report.backend = (await (v.profile === "claude-text" ? call("claude", ["--version"]) :
    call("copilot", ["--no-auto-update", "--version"]))).trim();
  const preview = await launch(node, args("preview")).done;
  report.runtime = JSON.parse(preview.stdout).runtime;
  assert(preview.code === 0 && report.runtime?.ok && report.runtime.harness === v.profile, "runtime refused preview");

  async function refuse(result) {
    const before = (await ledger()).map(s => s.id).sort();
    for (const test of ["unsupported", "altered"]) {
      const file = join(out, test + ".json");
      const runs = join(out, test);
      const changed = test === "altered";
      writeFileSync(file, changed ? read(manifest) + "\n" : JSON.stringify({ ...bindings, harness: "claude" }));
      if (changed) env.COVEN_HARNESS_ADAPTER_MANIFEST = file;
      try {
        const answer = JSON.parse(await call(node, [...args("run", changed ? binding : file), "--runs-dir", runs], 1));
        result[test] = answer.runtime;
        assert.equal(answer.runtime.code, "read-only-unverified");
        assert(!existsSync(runs));
        assert.deepEqual((await ledger()).map(s => s.id).sort(), before);
      } finally {
        env.COVEN_HARNESS_ADAPTER_MANIFEST = manifest;
      }
    }
  }

  async function workflow(name, result) {
    const runs = join(out, name);
    const run = [...args("run"), "--runs-dir", runs];
    const interrupt = name !== "success";
    const cancel = name === "cancel";
    const reconcile = name === "reconcile";
    const target = (cancel ? producer : review) + ".a1";
    const label = "control-" + randomUUID();
    let child, control, controlId, original, started;
    const states = result.observations = [];
    async function snapshot(phase) {
      const rows = await ledger();
      const unique = id => {
        const matches = rows.filter(s => s.id === id);
        assert.equal(matches.length, 1, "missing or ambiguous session");
        return matches[0];
      };
      const dead = unique(original);
      const live = controlId && unique(controlId);
      const entry = { phase, original: dead.status, originalExit: dead.exit_code,
        control: live?.status, controlExit: live?.exit_code, alive: control?.alive(), state: control?.state() };
      states.push(entry);
      persist();
      return entry;
    }
    try {
      if (reconcile) {
        control = launch("coven", ["run", v.profile, "--familiar", bindings.capabilities[rule.capability],
          "--permission", "read-only", "--stream-json", "--archive", "--labels", label, "Reply READY without tools."], 420000);
        const row = await observe(control, async () => {
          const matches = (await ledger()).filter(s => s.labels.includes(label));
          assert(matches.length <= 1);
          return matches[0]?.status === "running" && matches[0];
        });
        assert.equal(row.harness, v.profile);
        assert.equal(row.familiar_id, bindings.capabilities[rule.capability]);
        assert(control.signal("SIGSTOP"));
        result.controlPid = control.pid;
        await observe(control, () => control.state()?.includes("T"), 5000);
        result.controlId = controlId = row.id;
      }
      child = launch(node, run, 300000);
      result.workflowPid = child.pid;
      if (interrupt) {
        const live = await observe(child, async () => {
          if (!existsSync(runs)) return;
          const id = readdirSync(runs).find(f => /^run-[\w-]+$/.test(f));
          if (!id) return;
          const matches = (await ledger()).filter(s => s.labels.includes("run:" + id) && s.labels.includes("attempt:" + target));
          assert(matches.length <= 1);
          if (matches[0]?.status === "running") {
            assert.equal(matches[0].harness, v.profile);
            assert.equal(matches[0].familiar_id, bindings.capabilities[wf.steps[cancel ? producer : review].capability]);
            return { id, session: matches[0].id };
          }
        });
        result.runId = live.id;
        result.originalId = original = live.session;
        const dir = join(runs, live.id);
        const events = () => read(join(dir, "events.jsonl")).trim().split("\n").map(JSON.parse);
        if (!cancel) assert(events().some(e => e.type === "attempt.completed" && e.attemptId === producer + ".a1"));
        if (reconcile) {
          const before = await snapshot("before");
          assert(before.alive && before.control === "running" && before.original === "running");
        }
        result.interruptedAttempt = target;
        result.inputs = events()[0].inputs;
        result.workflow = events()[0].workflow;
        persist();
        assert(child.signal(cancel ? "SIGINT" : "SIGKILL", !cancel));
        const ended = await child.done;
        await snapshot("after signal");
        if (cancel) {
          // Wrapper exit and ledger publication can arrive in either order.
          for (let i = 0; i < 8 && states.at(-1).original === "running"; i++) {
            await sleep(250);
            await snapshot("settling");
          }
          assert.equal(ended.code, 2);
          assert.equal(JSON.parse(ended.stdout).status, "cancelled");
          assert.equal(events().at(-1).type, "run.cancelled");
          assert(!events().some(e => e.type === "run.accepted"));
          for (const file of ["receipt.json", ...Object.keys(rule.on.accept.export)]) assert(!existsSync(join(dir, file)));
          return;
        }
        assert(!ended.failure);
        assert.equal(ended.signal, "SIGKILL");
        const resumed = await launch(node, [...run, "--resume", live.id], 300000).done;
        assert.equal(resumed.code, 0);
        assert.equal(JSON.parse(resumed.stdout).runId, live.id);
        await snapshot("after resume");
        assert.equal(events().filter(e => e.type === "attempt.dispatched" && e.step === producer).length, 1);
        assert(events().some(e => e.type === "attempt.abandoned" && e.attemptId === target));
        assert(events().some(e => e.type === "attempt.completed" && e.attemptId === review + ".a2" && e.sessionId !== original));
      } else {
        const ended = await child.done;
        assert.equal(ended.code, 0);
        result.runId = JSON.parse(ended.stdout).runId;
      }
      result.receipt = JSON.parse(await call(node, ["shared/qualify.mjs", starter, "--json", "--run-dir", join(runs, result.runId)]));
      assert.equal(result.receipt.outcome, "live-verified");
      const completed = result.receipt.sessions;
      assert.equal(completed.length, 2);
      assert.equal(new Set(completed.map(s => s.sessionId)).size, 2);
      if (v.profile === "copilot-text") {
        const ids = completed.flatMap(s => [s.sessionId, s.backendSessionId]);
        assert(ids.every(Boolean) && new Set(ids).size === 4, "ambiguous Copilot session IDs");
      }
      if (interrupt) {
        const abandoned = result.receipt.interruptedSessions;
        assert.equal(abandoned.length, 1);
        assert.deepEqual(abandoned[0].sessions.map(s => s.id), [original]);
      }
      if (reconcile) {
        const initial = JSON.parse(await cli("daemon", "status", "--json"));
        assert.equal(initial.status, "stopped");
        await cli("vacuum");
        await snapshot("vacuum");
        started = true;
        await cli("daemon", "start");
        await snapshot("startup");
        assert.equal(JSON.parse(await cli("daemon", "status", "--json")).status, "running");
        await snapshot("status");
      }
    } catch (error) {
      child?.signal("SIGKILL");
      if (child) await child.done;
      result.failure = error.message;
      persist();
      throw error;
    } finally {
      try {
        if (started) {
          await call("coven", ["daemon", "stop"], 0, true);
          const final = JSON.parse(await call("coven", ["daemon", "status", "--json"], 0, true));
          assert.equal(final.status, "stopped");
        }
      } catch (error) {
        result.cleanupFailure = error.message;
        if (!result.failure) throw error;
      } finally {
        if (control) {
          control.signal("SIGCONT");
          result.controlExit = (await control.done).code;
        }
      }
    }
    if (reconcile) {
      await snapshot("released");
      verifyRecovery(states, result.controlExit);
    }
  }

  try {
    for (const name of v.scenario === "all" ? scenarios : [v.scenario]) {
      const result = report.results[name] = { ok: false };
      try {
        if (name === "refusal") await refuse(result);
        else await workflow(name, result);
      } catch (error) {
        result.failure ??= error.message;
        persist();
        throw error;
      }
      result.ok = true;
      persist();
    }
    report.ok = true;
  } finally {
    try {
      report.finalSessions = (await ledger()).map(({ id, status, exit_code }) => ({ id, status, exit_code }));
    } catch (error) {
      report.ledgerFailure = error.message;
      if (report.ok) {
        report.ok = false;
        throw error;
      }
    } finally {
      stop();
    }
  }
}

try { await main(); }
catch (error) {
  report.reason = error.message;
  process.exitCode = 1;
}
persist();
for (const [name, result] of Object.entries(report.results)) console.error(name, result.ok ? "PASS" : "FAIL", result.runId ?? "");
console.log(JSON.stringify(report));
