import { supported, matchesNative } from "../host/qualification.ts";
import { incomplete, verifyLedger } from "./ledger.mjs";
import { lstat, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { assertRunId, parseJournal } from "../host/runner.ts";
import { reviewedExport, validateWorkflow } from "../host/bindings.ts";
import { parseDecision, sha256, workflowDigest } from "../host/validate.ts";
import { isDecideStep } from "../host/types.ts";

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function match(actual, expected, field) {
  check(isDeepStrictEqual(actual, expected), field + " mismatch");
}

function digests(files) {
  return Object.fromEntries(Object.entries(files).map(([name, body]) => [name, sha256(body)]));
}

async function read(dir, relative) {
  let path = dir;
  for (const part of relative.split("/")) {
    check(part && part !== "." && part !== ".." && !part.includes("\\"), "Unsafe evidence path");
    path = join(path, part);
    const stat = await lstat(path);
    check(stat.isFile() || stat.isDirectory(), relative + " must be local regular evidence");
  }
  return new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(await readFile(path));
}

export async function inspectRun(report, wf, policy) {
  const problems = validateWorkflow(wf);
  check(!problems.length, problems.join(" "));
  const dir = report.runDir;
  const events = parseJournal(await read(dir, "events.jsonl"));
  const [start] = events;
  check(start?.type === "run.started" && events.filter(e => e.type === start.type).length === 1,
    "Expected exactly one run.started at the beginning of events.jsonl");
  const { runId, workflow, executor, bindings, inputs, workflowDigest: digest } = start;
  check(typeof runId === "string" && typeof executor === "string", "run.started needs a run ID and executor");
  const live = /^coven:.+/.test(executor);
  Object.assign(report, { runId, workflow, workflowDigest: digest, executor, bindings, inputs, live });
  if ("preflight" in start || "runtimeDigest" in start) {
    check(live && start.preflight && supported(start.preflight), "Missing or unsupported runtime evidence");
    match(start.runtimeDigest, workflowDigest(start.preflight), "Runtime digest");
    match(executor, "coven:" + start.preflight.profile, "Runtime profile");
    report.preflight = start.preflight;
  } else if (live) {
    report.preflight = null;
  }
  match(assertRunId(runId), basename(dir), "Run directory and run ID");
  match(workflow, wf.name, "Workflow name");
  check(digest && (digest === workflowDigest({ workflow: wf, policy: policy.version }) ||
    digest === policy.legacyDigest?.(wf)), "Restore the workflow and policy version used by this run");
  check(live || /^scripted(:.+)?$/.test(executor), "Unknown executor");
  const snapshots = {};
  for (const [key, file] of Object.entries(wf.inputs)) snapshots[key] = await read(dir, "inputs/" + file);
  match(digests(snapshots), inputs, "Input snapshot digests");

  for (const { capability } of Object.values(wf.steps)) {
    check(typeof bindings?.[capability] === "string" && bindings[capability].trim(), "Missing binding for " + capability);
  }
  const commits = events.filter(e => e.type === "run.accepted");
  check(commits.length <= 1, "Duplicate run.accepted");
  const [commit] = commits;
  const terminal = events.findLast(e => ["run.accepted", "run.cancelled", "run.needs-operator",
    "run.interrupted", "run.resumed"].includes(e.type));
  report.status = terminal?.type.slice(4) ?? "unfinished";
  const { records, outputs, review, receiptAttempts } = await replayAttempts(events, report, wf, policy);
  if (!commit) {
    if (live) await verifyLedger(report);
    const reason = "Missing run.accepted: " + (terminal?.reason ?? "inspect the unfinished journal");
    if (events.some(e => e.type === "acceptance.refused")) throw new Error(reason);
    throw incomplete(reason);
  }
  check(terminal === commit && !events.some(e => ["acceptance.refused", "run.cancelled"].includes(e.type) ||
    (e.type === "run.needs-operator" && e.cause !== "deadline")), "Conflicting terminal events");
  check(review && events.indexOf(review) < events.indexOf(commit), "Missing accepting review before run.accepted");
  await verifyExports({ report, wf, policy, start, snapshots, commit, records, outputs, review, receiptAttempts });
  if (live) await verifyLedger(report);
}

async function replayAttempts(events, report, wf, policy) {
  const { bindings, inputs, runDir: dir } = report;
  const attempts = report.attempts = [];
  const outputs = new Map();
  const records = new Map();
  const counts = new Map();
  const extras = new Map();
  const active = new Set();
  let review;
  let receiptAttempts;
  for (const event of events) {
    const { type, attemptId, step, familiar, read: reads } = event;
    const record = records.get(attemptId);
    if (Object.hasOwn(event, "runId")) match(event.runId, report.runId, type + " run ID");
    if (receiptAttempts) check(["attempt.completed", "attempt.failed"].includes(type), "Unexpected event after acceptance");
    // An unrelated parallel step may settle after the host has serialized the receipt.
    if (type === "run.accepted") receiptAttempts = structuredClone(attempts);
    if (type === "attempt.dispatched") {
      check(Object.hasOwn(wf.steps, step), "Unknown step " + step);
      counts.set(step, (counts.get(step) ?? 0) + 1);
      match(attemptId, step + ".a" + counts.get(step), "Attempt ID for " + step);
      check(familiar && familiar === bindings[wf.steps[step].capability], attemptId + " familiar mismatch");
      check(!active.has(step) && !outputs.has(step), "Unexpected redispatch for " + step);
      active.add(step);
      const expected = {};
      for (const name of wf.steps[step].reads) {
        if (name.endsWith(".output")) {
          const source = outputs.get(name.slice(0, -7));
          check(source, attemptId + " missing dependency " + name);
          expected[name] = sha256(source.body);
        } else {
          for (const key of wf.groups?.[name] ?? [name]) expected[key] = inputs[key];
        }
      }
      match(reads, { ...expected, ...extras.get(step) }, attemptId + " read digests");
      const attempt = { attemptId, step, familiar, read: reads, status: "dispatched" };
      attempts.push(attempt);
      records.set(attemptId, attempt);
    } else if (type.startsWith("attempt.")) {
      check(record?.status === "dispatched", "Missing or conflicting dispatch for " + attemptId);
      active.delete(record.step);
      record.status = type.slice(8);
      check(["completed", "failed", "abandoned"].includes(record.status), "Unknown " + type);
      if (record.status !== "completed") continue;
      const body = await read(dir, "attempts/" + attemptId + ".out");
      match(sha256(body), event.outputDigest, attemptId + " output digest");
      record.outputDigest = event.outputDigest;
      for (const key of ["sessionId", "backendSessionId", "nativeRuntime"]) {
        if (Object.hasOwn(event, key)) record[key] = event[key];
      }
      if (report.preflight) check(matchesNative(report.preflight, record.nativeRuntime), "Inconsistent native runtime for " + attemptId);
      else check(!record.nativeRuntime, "Missing runtime preflight");
      check(report.live || (!record.sessionId && !record.backendSessionId), "Scripted attempt carries live session IDs");
      outputs.set(record.step, { attemptId, body });
    } else if (type === "review.decided") {
      const rule = record && wf.steps[record.step];
      check(rule && isDecideStep(rule) && outputs.get(record.step)?.attemptId === attemptId,
        "Decision requires a completed review: " + attemptId);
      const rc = rule.on.requestChanges;
      match(event.reviewed, outputs.get(rc.returnTo)?.attemptId, "Review target");
      const decision = parseDecision(outputs.get(record.step).body);
      policy.validateDecision?.(decision);
      match(event.decision, decision.decision, "Reviewer decision");
      match(event.findings, decision.findings, "Reviewer findings");
      if (decision.decision === "accept") {
        review = event;
      } else if (event.include) {
        const include = {};
        for (const name of rc.include) {
          const body = name === record.step + ".findings" ? decision.findings.map(f => "- " + f).join("\n")
            : outputs.get(name.slice(0, -7))?.body;
          if (body !== undefined) include["revision:" + name] = body;
        }
        match(event.include, include, attemptId + " revision context");
        extras.set(rc.returnTo, digests(include));
        // Invalidate the returned output and its transitive dependents as in host replay.
        const stale = new Set([rc.returnTo]);
        for (const id of stale) {
          for (const [key, value] of Object.entries(wf.steps)) {
            if (value.reads.includes(id + ".output")) stale.add(key);
          }
        }
        for (const id of [...stale, rc.then]) outputs.delete(id);
      }
    }
  }
  return { records, outputs, review, receiptAttempts };
}

async function verifyExports({ report, wf, policy, start, snapshots, commit, records, outputs, review, receiptAttempts }) {
  const dir = report.runDir;
  const reviewer = records.get(commit.acceptance);
  const step = reviewer && wf.steps[reviewer.step];
  check(step && isDecideStep(step), "Acceptance must name a decision step");
  const producer = step.on.requestChanges.returnTo;
  const artifact = outputs.get(producer);
  const decisionOutput = outputs.get(reviewer.step);
  check(artifact && decisionOutput, "Missing completed producer or reviewer");
  match(decisionOutput.attemptId, commit.acceptance, "Reviewer attempt");
  match(review.attemptId, commit.acceptance, "Journal review");
  match(review.reviewed, artifact.attemptId, "Reviewed attempt");
  match(commit.artifactAttempt, artifact.attemptId, "Accepted attempt");
  match(commit.artifactSha256, sha256(artifact.body), "Accepted digest");
  match(reviewer.read[producer + ".output"], commit.artifactSha256, "Reviewer input digest");
  const decision = parseDecision(decisionOutput.body);
  match(decision.decision, "accept", "Reviewer decision");
  const errors = policy.verify(snapshots, artifact.body, decision);
  check(!errors.length, "Domain policy refused: " + errors.join("; "));

  const raw = await read(dir, "receipt.json");
  let receipt;
  try { receipt = JSON.parse(raw); } catch { throw new Error("Invalid receipt.json"); }
  match(receipt?.preflight, start.preflight, "Receipt runtime");
  match(receipt?.attempts, receiptAttempts, "Receipt attempts");
  for (const field of ["workflow", "executor", "bindings", "runId", "status"]) {
    match(receipt[field], report[field], "Receipt " + field);
  }
  const domain = policy.receipt?.(snapshots);
  for (const [key, value] of Object.entries(domain?.metadata ?? {})) match(receipt[key], value, "Receipt " + key);
  for (const [key, value] of Object.entries(domain?.acceptance ?? {})) match(receipt.acceptance[key], value, "Receipt acceptance " + key);
  match(receipt.startedAt, start.t, "Receipt start time");
  report.accepted = { artifact: reviewedExport(step), attemptId: artifact.attemptId, sha256: commit.artifactSha256 };
  match(receipt.accepted, report.accepted, "Receipt artifact");
  report.review = { attemptId: reviewer.attemptId, familiar: reviewer.familiar, reviewed: artifact.attemptId };
  for (const [key, value] of Object.entries(report.review)) match(receipt.acceptance[key], value, "Receipt review " + key);
  const files = {};
  for (const [file, ref] of Object.entries(step.on.accept.export)) {
    files[file] = ref.endsWith(".output") ? outputs.get(ref.slice(0, -7)).body :
      policy.evidence(ref.slice(ref.lastIndexOf(".") + 1), snapshots, artifact.attemptId, decision);
  }
  report.exports = digests(files);
  match(receipt.exports, report.exports, "Receipt exports");
  for (const [file, key] of Object.entries(wf.inputExports ?? {})) files[file] = snapshots[key];
  for (const [file, body] of Object.entries(files)) match(await read(dir, file), body, file + " exported bytes");
  match(commit.files, digests({ ...files, "receipt.json": raw }), "run.accepted file digests");
}
