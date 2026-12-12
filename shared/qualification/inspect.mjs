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
  const live = /^coven:.+/.test(executor);
  Object.assign(report, { runId, workflow, workflowDigest: digest, executor, bindings, inputs, live });
  match(assertRunId(runId), basename(dir), "Run directory and run ID");
  match(workflow, wf.name, "Workflow name");
  check(digest && (digest === workflowDigest({ workflow: wf, policy: policy.version }) ||
    digest === policy.legacyDigest?.(wf)), "Restore the workflow and policy version used by this run");
  check(live || /^scripted(:.+)?$/.test(executor), "Unknown executor");
  const snapshots = {};
  for (const [key, file] of Object.entries(wf.inputs)) snapshots[key] = await read(dir, "inputs/" + file);
  match(digests(snapshots), inputs, "Input snapshot digests");

  const commits = events.filter(e => e.type === "run.accepted");
  check(commits.length <= 1, "Duplicate run.accepted");
  const [commit] = commits;
  const terminal = events.findLast(e => ["run.accepted", "run.cancelled", "run.needs-operator",
    "run.interrupted", "run.resumed"].includes(e.type));
  report.status = terminal?.type.slice(4) ?? "unfinished";
  const attempts = report.attempts = [];
  const outputs = new Map();
  const records = new Map();
  const counts = new Map();
  let review;
  for (const event of events) {
    const { type, attemptId, step, familiar, read: reads } = event;
    const record = records.get(attemptId);
    if (type === "attempt.dispatched") {
      check(Object.hasOwn(wf.steps, step), "Unknown step " + step);
      counts.set(step, (counts.get(step) ?? 0) + 1);
      match(attemptId, step + ".a" + counts.get(step), "Attempt ID for " + step);
      check(familiar && familiar === bindings[wf.steps[step].capability], attemptId + " familiar mismatch");
      const attempt = { attemptId, step, familiar, read: reads, status: "dispatched" };
      attempts.push(attempt);
      records.set(attemptId, attempt);
    } else if (type.startsWith("attempt.")) {
      check(record?.status === "dispatched", "Missing or conflicting dispatch for " + attemptId);
      record.status = type.slice(8);
      check(["completed", "failed", "abandoned"].includes(record.status), "Unknown " + type);
      if (record.status !== "completed") continue;
      const body = await read(dir, "attempts/" + attemptId + ".out");
      match(sha256(body), event.outputDigest, attemptId + " output digest");
      record.outputDigest = event.outputDigest;
      for (const key of ["sessionId", "backendSessionId"]) {
        if (Object.hasOwn(event, key)) record[key] = event[key];
      }
      outputs.set(record.step, { attemptId, body });
    } else if (type === "review.decided" && event.decision === "accept") {
      review = event;
    }
  }
  if (!commit) {
    throw Object.assign(new Error("Missing run.accepted: " + (terminal?.reason ?? "inspect the unfinished journal")), { incomplete: true });
  }
  check(terminal === commit && !events.some(e => e.type === "acceptance.refused"), "Conflicting terminal events");
  check(review && events.indexOf(review) < events.indexOf(commit), "Missing accepting review before run.accepted");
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
  policy.validateDecision?.(decision);
  match(decision.decision, "accept", "Reviewer decision");
  match(decision.findings, review.findings, "Reviewer findings");
  const errors = policy.verify(snapshots, artifact.body, decision);
  check(!errors.length, "Domain policy refused: " + errors.join("; "));

  const raw = await read(dir, "receipt.json");
  const receipt = JSON.parse(raw);
  for (const field of ["workflow", "executor", "bindings", "runId", "status", "attempts"]) {
    match(receipt[field], report[field], "Receipt " + field);
  }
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
  if (live) throw Object.assign(new Error("Live ledger verification pending"), { incomplete: true });
}
