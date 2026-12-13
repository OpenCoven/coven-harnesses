import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { validateWorkflow, planWaves } from "./host/bindings.ts";
import { parseJournal } from "./host/runner.ts";
import { parseDecision, sha256 } from "./host/validate.ts";
import { inspectRun } from "./qualification/inspect.mjs";

const usage = "Usage: node shared/conformance.mjs <workflow> [--json]";
const root = fileURLToPath(new URL("../", import.meta.url));
const report = { ok: false, node: process.version, checks: [] };
let current = "arguments";
function check(value, reason) {
  if (!value) throw new Error(reason);
}
function passed(evidence) {
  report.checks.push({ name: current, status: "passed", evidence });
}

function snapshot(dir) {
  return readdirSync(dir, { recursive: true }).sort().map(name => {
    const path = join(dir, name);
    const stat = statSync(path);
    return [name, stat.mtimeMs, stat.isFile() && sha256(readFileSync(path))];
  });
}

async function exercise(name) {
  const domain = join(root, "starters", name);
  const dir = report.directory = mkdtempSync(join(resolve(tmpdir()), "conformance-"));
  const env = { HOME: dir, COVEN_HOME: join(dir, "absent"), TMPDIR: dir, TEMP: dir, TMP: dir, PATH: dir };
  process.env = { ...env };
  // Like qualify.mjs, this command loads trusted project code. Only allow recorded turns.
  function replay(command, ...args) {
    const child = spawnSync(process.execPath, ["harness.mjs", command, name, "--executor", "scripted",
      "--json", ...args], { cwd: root, env, encoding: "utf8", timeout: 120000 });
    if (child.error) throw child.error;
    let result;
    try { result = JSON.parse(child.stdout); }
    catch { throw new Error(child.stderr || child.stdout || "No launcher response"); }
    check(child.status === 0 || (child.status === 2 && result.status === "needs-operator"),
      result.error || result.reason || result.problems?.join(" ") || child.stderr || "Launcher failed");
    return result;
  }
  current = "definition";
  const { default: wf } = await import(pathToFileURL(join(domain, "src/workflow.ts")));
  const { policy } = await import(pathToFileURL(join(domain, "src/policy.ts")));
  check(wf.name === name, "Workflow identity must match " + name);
  check(typeof policy.version === "string" && policy.version.trim() && typeof policy.verify === "function",
    "Expected a versioned verifier in src/policy.ts");
  const problems = validateWorkflow(wf);
  check(!problems.length, problems.join(" "));
  for (const [id, step] of Object.entries(wf.steps)) {
    check(step.capability?.trim() && (step.decide ?? step.produce)?.trim(), "Missing capability or instruction for " + id);
    if ("decide" in step) {
      const rule = step.on.requestChanges;
      check(Number.isSafeInteger(rule.maxRevisions) && rule.maxRevisions >= 0 &&
        rule.onLimit === "needs-operator", "Invalid revision limit for " + id);
    }
  }
  check([wf.limits.concurrency, wf.limits.deadlineMs].every(n => Number.isSafeInteger(n) && n > 0),
    "Concurrency and deadlineMs must be positive integers");
  passed({ workflow: name, policy: policy.version, steps: Object.keys(wf.steps) });

  current = "inputs";
  for (const path of [...Object.values(wf.inputs), "fixtures/familiars.toml", "coven.bindings.json"]) {
    check(statSync(join(domain, path)).isFile(), "Expected a file at " + path);
  }
  passed({ inputs: wf.inputs, groups: wf.groups ?? {} });

  current = "preview";
  const plan = replay("preview");
  check(plan.ok && isDeepStrictEqual(plan.waves, planWaves(wf)) && isDeepStrictEqual(plan.limits, wf.limits)
    && isDeepStrictEqual(plan.effects, ["read " + Object.values(wf.inputs).join(", "), "write runs/<run-id>/ (local only)"])
    && Object.values(wf.steps).every(s => plan.bindings[s.capability]?.familiar),
    "Preview disagrees with workflow or lacks effects or bindings");
  passed(plan);

  current = "scripted";
  const run = replay("run", "--runs-dir", dir);
  check(run.status === "accepted", run.reason || "Expected recorded acceptance");
  const journal = join(run.runDir, "events.jsonl");
  const events = parseJournal(readFileSync(journal, "utf8"));
  const trace = events[0].executor;
  check(trace.startsWith("scripted:"), "Expected a named scripted trace");
  function validateTrace(file) {
    const { steps } = JSON.parse(readFileSync(file, "utf8"));
    for (const [id, entries] of Object.entries(steps)) {
      check(Object.hasOwn(wf.steps, id), "Unknown trace step " + id);
      check(Array.isArray(entries) && entries.length, "Missing trace entries for " + id);
    }
  }
  validateTrace(resolve(domain, trace.slice("scripted:".length)));
  passed({ runId: run.runId, attempts: run.attempts.map(a => a.attemptId), trace: events[0].executor });

  current = "inspection";
  const before = snapshot(run.runDir);
  const evidence = { runDir: run.runDir };
  await inspectRun(evidence, wf, policy);
  const again = { runDir: run.runDir };
  await inspectRun(again, wf, policy);
  check(isDeepStrictEqual(evidence, again) && isDeepStrictEqual(before, snapshot(run.runDir)),
    "Repeated inspection changed evidence");
  passed({ accepted: evidence.accepted, review: evidence.review, exports: evidence.exports });

  current = "resume";
  const resumed = replay("run", "--runs-dir", dir, "--resume", run.runId);
  check(resumed.status === "accepted" && resumed.runId === run.runId &&
    isDeepStrictEqual(before, snapshot(run.runDir)), "Accepted resume changed the run");
  passed({ runId: run.runId });

  current = "corruption";
  // Keep the successful run intact. Only damage a disposable replica.
  const damaged = join(dir, "changed", run.runId);
  cpSync(run.runDir, damaged, { recursive: true });
  appendFileSync(join(damaged, evidence.accepted.artifact), "changed");
  let refusal;
  try { await inspectRun({ runDir: damaged }, wf, policy); }
  catch (err) { refusal = err.message; }
  check(refusal?.includes("exported bytes"), refusal || "Inspector accepted changed bytes");
  passed(refusal);

  current = "domain-refusal";
  const negative = join(domain, "fixtures/refusal.trace.json");
  if (!existsSync(negative)) {
    report.checks.push({ name: current, status: "inapplicable", reason: "No fixtures/refusal.trace.json" });
    return;
  }
  validateTrace(negative);
  const bad = replay("run", "--runs-dir", dir, "--trace", negative);
  const log = parseJournal(readFileSync(join(bad.runDir, "events.jsonl"), "utf8"));
  const denied = log.find(e => e.type === "acceptance.refused");
  check(bad.status === "needs-operator" && denied?.reviewed && denied.problems?.length &&
    !log.some(e => e.type === "run.accepted"), "Expected mechanical refusal of an approved result");
  const decision = readFileSync(join(bad.runDir, "attempts", denied.attemptId + ".out"), "utf8");
  check(parseDecision(decision).decision === "accept", "Refusal requires a recorded approval");
  const files = ["receipt.json", ...Object.keys(wf.inputExports ?? {}),
    ...Object.values(wf.steps).flatMap(s => Object.keys(s.on?.accept.export ?? {}))];
  check(files.every(file => !existsSync(join(bad.runDir, file))), "Refusal left exported files");
  passed({ runId: bad.runId, problems: denied.problems });
}

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, strict: false, options: {
    json: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.log(usage + "\nRun trusted local fixtures only. Exit 0 passed, 1 failed, 2 unavailable.");
  } else {
    check(Object.keys(values).every(k => k === "json") && positionals.length === 1 &&
      /^[a-z0-9][a-z0-9-]*$/.test(positionals[0]), usage);
    report.workflow = positionals[0];
    await exercise(report.workflow);
    report.ok = true;
  }
} catch (err) {
  const unavailable = ["ENOENT", "ERR_MODULE_NOT_FOUND", "ETIMEDOUT"].includes(err.code);
  report.firstFailure = current + ": " + err.message;
  report.checks.push({ name: current, status: unavailable ? "unavailable" : "failed", reason: err.message });
  process.exitCode = unavailable ? 2 : 1;
}
if (report.checks.length) {
  if (process.argv.includes("--json")) console.log(JSON.stringify(report));
  else {
    for (const item of report.checks) console.log(item.status, item.name, item.reason ?? JSON.stringify(item.evidence));
    if (report.directory) console.log("Evidence:", report.directory);
  }
}
