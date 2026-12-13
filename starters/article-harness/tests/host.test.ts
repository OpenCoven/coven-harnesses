// Host behavior the starter must keep for any domain: binding before work,
// parallel starts, bounded revisions, refused acceptance, recovery and cancel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, appendFile, chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import workflow from "../src/workflow.ts";
import { parseRoster, preview } from "../../../shared/host/bindings.ts";
import { CovenExecutor, MAX_PROMPT_BYTES, ScriptedExecutor, buildPrompt, extractResult, parseCovenResult } from "../../../shared/host/executors.ts";
import type { Trace } from "../../../shared/host/executors.ts";
import { parseJournal, runWorkflow } from "../src/run.ts";
import type { Workflow } from "../../../shared/host/types.ts";
import { BINDINGS, events, loadTrace, scratchRoot, scripted } from "./helpers.ts";

const exists = (p: string) => access(p).then(() => true, () => false);

const ROSTER = `
# comment
[[familiar]]
id = "nova"
display_name = "Nova"
role = "Queen / Orchestrator"

[[familiar]]
id = "sage"
display_name = "Sage"

[[familiar]]
id = "charm"
display_name = "Charm"
`;

test("preview names an unbound capability and the eligible familiars before work starts", () => {
  const roster = parseRoster(ROSTER);
  assert.deepEqual(roster.map((f) => f.id), ["nova", "sage", "charm"]);

  const p = preview(workflow, roster, { capabilities: { "source-review": "sage", coordination: "nova" } });
  assert.equal(p.ok, false);
  assert.match(p.problems.join("\n"), /"editorial-writing" is unbound.*nova, sage, charm/);

  const ghost = preview(workflow, roster, { capabilities: { ...BINDINGS, "editorial-writing": "ghost" } });
  assert.match(ghost.problems.join("\n"), /"ghost", which is not in this Coven/);

  const good = preview(workflow, roster, { capabilities: BINDINGS });
  assert.equal(good.ok, true);
  assert.deepEqual(good.waves, [["checkSources", "draft"], ["review"]]);
});

test("independent steps run in parallel; source findings are reused across revisions", async () => {
  const root = await scratchRoot();
  const exec = new ScriptedExecutor(await loadTrace("desktop"), root);
  const res = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: exec });
  assert.equal(res.status, "accepted");
  assert.equal(exec.maxInFlight, 2);
  assert.deepEqual(
    exec.calls.map((c) => c.attemptId),
    ["checkSources.a1", "draft.a1", "review.a1", "draft.a2", "review.a2"],
  );
  const revision = exec.calls.find((c) => c.attemptId === "draft.a2")!;
  assert.ok(revision.inputs["revision:review.findings"].includes("any device"));
  assert.ok(revision.inputs["revision:draft.output"].startsWith("Recover your draft on any device."));
  assert.equal(exec.calls.find((c) => c.attemptId === "review.a2")!.familiar, "nova");
});

test("the revision limit ends in needs-operator and exports nothing", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("desktop");
  const reject = trace.steps.review[0];
  trace.steps.review = [reject, reject, reject];
  const res = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: new ScriptedExecutor(trace, root) });
  assert.equal(res.status, "needs-operator");
  assert.match(res.reason!, /revision limit \(2\)/);
  assert.equal(res.attempts.filter((a) => a.step === "draft").length, 3);
  assert.equal(await exists(join(res.runDir, "draft.md")), false);
});

test("the host refuses an acceptance whose quote is not in the source", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("mobile");
  const accept = trace.steps.review[0].output as any;
  accept.claims[0] = { ...accept.claims[0], quote: "Draft recovery is available on iOS and Android." };
  const res = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: new ScriptedExecutor(trace, root) });
  assert.equal(res.status, "needs-operator");
  assert.match(res.reason!, /claim 1: quote is not verbatim in mobile-roadmap/);
  assert.equal(await exists(join(res.runDir, "receipt.json")), false);
  assert.ok((await events(res.runDir)).some((e) => e.type === "acceptance.refused"));
});

test("a malformed decision goes to the operator instead of being guessed at", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("mobile");
  trace.steps.review = [{ output: "Looks great, ship it!" }];
  const res = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: new ScriptedExecutor(trace, root) });
  assert.equal(res.status, "needs-operator");
  assert.match(res.reason!, /not valid JSON/);
});

test("an interrupted run resumes from its journal without redoing finished work", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("desktop");
  const crashing: Trace = structuredClone(trace);
  crashing.steps.review = [{ fail: "coordinator process killed" }];

  const first = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: new ScriptedExecutor(crashing, root) });
  assert.equal(first.status, "interrupted");

  // The builder edits the brief while the run is down; the run keeps its snapshot.
  await writeFile(join(root, "brief.md"), "Audience: someone else entirely\n");

  // The resumed review is the run's second review attempt (entries are indexed by attempt).
  const resumedTrace: Trace = structuredClone(trace);
  resumedTrace.steps.review = [trace.steps.review[0], trace.steps.review[0], trace.steps.review[1]];
  const exec = new ScriptedExecutor(resumedTrace, root);
  const resumed = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: exec, resume: first.runId });
  assert.equal(resumed.status, "accepted");
  assert.deepEqual(exec.calls.map((c) => c.attemptId), ["review.a2", "draft.a2", "review.a3"]);
  assert.match(await readFile(join(resumed.runDir, "brief.md"), "utf8"), /on desktop/);

  const evs = await events(resumed.runDir);
  assert.ok(evs.some((e) => e.type === "run.resumed"));
  assert.equal(evs.filter((e) => e.type === "run.accepted").length, 1);

  // Resuming an accepted run is a no-op: acceptance is recorded once.
  const again = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: exec, resume: first.runId });
  assert.equal(again.status, "accepted");
  assert.equal((await events(resumed.runDir)).filter((e) => e.type === "run.accepted").length, 1);
});

test("cancelling with work in flight withholds every export", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("desktop");
  trace.steps.checkSources[0].delayMs = 500;
  trace.steps.draft[0].delayMs = 500;
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  const res = await runWorkflow({
    root,
    workflow,
    bindings: BINDINGS,
    executor: new ScriptedExecutor(trace, root),
    signal: controller.signal,
  });
  assert.equal(res.status, "cancelled");
  assert.equal(await exists(join(res.runDir, "draft.md")), false);
  assert.equal(await exists(join(res.runDir, "receipt.json")), false);
});

// ---- regressions from Cody's review -------------------------------------

test("an empty or tiny claim cannot satisfy the trace check", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("mobile");
  (trace.steps.review[0].output as any).claims = [{ text: "", sourceId: "mobile-roadmap", quote: "" }];
  const res = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: new ScriptedExecutor(trace, root) });
  assert.equal(res.status, "needs-operator");
  assert.match(res.reason!, /at least 3 words/);
  assert.equal(await exists(join(res.runDir, "receipt.json")), false);
});

test("the run deadline stops a hung attempt instead of waiting for it", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("desktop");
  trace.steps.draft[0].delayMs = 5000;
  const started = Date.now();
  const res = await runWorkflow({
    root,
    workflow: { ...workflow, limits: { ...workflow.limits, deadlineMs: 150 } },
    bindings: BINDINGS,
    executor: new ScriptedExecutor(trace, root),
  });
  assert.equal(res.status, "needs-operator");
  assert.match(res.reason!, /deadline/);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started}ms`);
});

test("a crash between the accept decision and run.accepted is finished by resume, once", async () => {
  const root = await scratchRoot();
  const first = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: await scripted("desktop", root) });
  const journal = join(first.runDir, "events.jsonl");
  const kept = (await readFile(journal, "utf8")).split("\n").filter((l) => l && !l.includes('"run.accepted"'));
  await writeFile(journal, kept.join("\n") + "\n");
  await writeFile(join(first.runDir, "receipt.json"), "stale");

  const resumed = await runWorkflow({
    root,
    workflow,
    bindings: BINDINGS,
    executor: await scripted("desktop", root),
    resume: first.runId,
  });
  assert.equal(resumed.status, "accepted");
  const evs = await events(resumed.runDir);
  assert.equal(evs.filter((e) => e.type === "run.accepted").length, 1);
  assert.equal(JSON.parse(await readFile(join(resumed.runDir, "receipt.json"), "utf8")).accepted.attemptId, "draft.a2");
});

test("a torn final journal line is dropped; corruption mid-journal is fatal", () => {
  assert.equal(parseJournal('{"t":"x","type":"a"}\n{"t":"y","ty').length, 1);
  assert.throws(() => parseJournal('{"t":"x","ty\n{"t":"y","type":"b"}\n'), /line 1 is corrupt/);
});

test("resume cuts a torn tail away before it appends, so the run can be resumed again", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("desktop");
  const killed: Trace = structuredClone(trace);
  killed.steps.review = [{ fail: "killed" }, { fail: "killed again" }];

  const first = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: new ScriptedExecutor(killed, root) });
  assert.equal(first.status, "interrupted");
  const journal = join(first.runDir, "events.jsonl");
  const torn = '{"t":"2026-12-09T00:00:00.000Z","ty';
  await appendFile(journal, torn);

  const second = await runWorkflow({
    root,
    workflow,
    bindings: BINDINGS,
    executor: new ScriptedExecutor(killed, root),
    resume: first.runId,
  });
  assert.equal(second.status, "interrupted");
  // Every line is whole again, and the fragment is kept as evidence.
  const evs = await events(first.runDir);
  assert.equal(evs.find((e) => e.type === "run.resumed").droppedTail, torn);

  const finishing: Trace = structuredClone(trace);
  finishing.steps.review = [{ fail: "unused" }, { fail: "unused" }, trace.steps.review[0], trace.steps.review[1]];
  const third = await runWorkflow({
    root,
    workflow,
    bindings: BINDINGS,
    executor: new ScriptedExecutor(finishing, root),
    resume: first.runId,
  });
  assert.equal(third.status, "accepted");
});

test("a final journal line that is whole but lost its newline is kept", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("desktop");
  const killed: Trace = structuredClone(trace);
  killed.steps.review = [{ fail: "killed" }];
  const first = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: new ScriptedExecutor(killed, root) });
  const journal = join(first.runDir, "events.jsonl");
  await writeFile(journal, (await readFile(journal, "utf8")).trimEnd());

  const resumedTrace: Trace = structuredClone(trace);
  resumedTrace.steps.review = [trace.steps.review[0], trace.steps.review[0], trace.steps.review[1]];
  const resumed = await runWorkflow({
    root,
    workflow,
    bindings: BINDINGS,
    executor: new ScriptedExecutor(resumedTrace, root),
    resume: first.runId,
  });
  assert.equal(resumed.status, "accepted");
  const evs = await events(first.runDir);
  assert.ok(evs.some((e) => e.type === "run.interrupted"));
  assert.equal(evs.find((e) => e.type === "run.resumed").droppedTail, undefined);
});

test("resume refuses to send work to familiars the run did not start with", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("desktop");
  trace.steps.review = [{ fail: "killed" }];
  const first = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: new ScriptedExecutor(trace, root) });
  assert.equal(first.status, "interrupted");
  await assert.rejects(
    runWorkflow({
      root,
      workflow,
      bindings: { ...BINDINGS, coordination: "astra" },
      executor: await scripted("desktop", root),
      resume: first.runId,
    }),
    /bindings changed since the run started \(coordination: nova -> astra\)/,
  );
});

test("resume refuses an executor or a workflow the run did not start with", async () => {
  const root = await scratchRoot();
  const trace = await loadTrace("desktop");
  const killed: Trace = structuredClone(trace);
  killed.steps.review = [{ fail: "killed" }];
  // The run starts live; the fixtures must not be able to finish it.
  const first = await runWorkflow({
    root,
    workflow,
    bindings: BINDINGS,
    executor: new ScriptedExecutor(killed, root, "coven:claude"),
  });
  assert.equal(first.status, "interrupted");
  const journal = join(first.runDir, "events.jsonl");
  const before = await readFile(journal, "utf8");

  const resume = (over: Partial<Parameters<typeof runWorkflow>[0]>) =>
    runWorkflow({
      root,
      workflow,
      bindings: BINDINGS,
      executor: new ScriptedExecutor(trace, root, "coven:claude"),
      resume: first.runId,
      ...over,
    });

  await assert.rejects(
    resume({ executor: new ScriptedExecutor(trace, root) }),
    /started with executor "coven:claude" and cannot be resumed with "scripted"/,
  );
  await assert.rejects(
    resume({ workflow: { ...workflow, limits: { ...workflow.limits, deadlineMs: 24 * 60 * 60 * 1000 } } }),
    /workflow changed since the run started/,
  );
  await assert.rejects(
    resume({ workflow: { ...workflow, steps: { ...workflow.steps, draft: { ...workflow.steps.draft, produce: "Write anything." } } } }),
    /workflow changed since the run started/,
  );
  // A refused resume leaves the journal exactly as it was.
  assert.equal(await readFile(journal, "utf8"), before);

  // A journal from before the digest was recorded cannot be verified, so it is refused too.
  const lines = before.split("\n");
  const started = JSON.parse(lines[0]);
  delete started.workflowDigest;
  await writeFile(journal, [JSON.stringify(started), ...lines.slice(1)].join("\n"));
  await assert.rejects(resume({}), /records no workflow digest/);
});

test("preview rejects a read the runner could never satisfy", () => {
  const roster = parseRoster(ROSTER);
  const bad = {
    ...workflow,
    steps: { ...workflow.steps, draft: { ...workflow.steps.draft, reads: ["brief", "review.findings"] } },
  };
  const p = preview(bad, roster, { capabilities: BINDINGS });
  assert.equal(p.ok, false);
  assert.match(p.problems.join("\n"), /draft reads "review.findings"/);
});

test("pipelined scheduling: a step starts when its own reads are ready, not when its wave finishes", async () => {
  const root = await scratchRoot();
  const line = "To recover a draft on desktop, reopen the editor and choose Recover draft.";
  const wf: Workflow = {
    ...workflow,
    steps: {
      fast: { capability: "source-review", reads: ["brief"], produce: "fast" },
      slow: { capability: "source-review", reads: ["brief"], produce: "slow" },
      after: { capability: "editorial-writing", reads: ["fast.output"], produce: "after" },
      review: {
        capability: "coordination",
        reads: ["slow.output", "after.output"],
        decide: "decide",
        on: {
          accept: { export: { "draft.md": "after.output", "claims.json": "review.claims" } },
          requestChanges: { returnTo: "after", include: [], then: "review", maxRevisions: 1, onLimit: "needs-operator" },
        },
      },
    },
  };
  const trace: Trace = {
    steps: {
      fast: [{ output: "fast" }],
      slow: [{ output: "slow" }],
      after: [{ output: line }],
      review: [
        {
          output: {
            decision: "accept",
            findings: [],
            claims: [{ text: line, sourceId: "desktop-release", quote: line }],
          },
        },
      ],
    },
  };
  // Keep slow in flight until after starts, independent of filesystem latency.
  const executor = new ScriptedExecutor(trace, root);
  const replay = executor.execute.bind(executor);
  let releaseSlow!: () => void;
  const afterStarted = new Promise<void>((resolve) => { releaseSlow = resolve; });
  executor.execute = async (assignment, signal) => {
    if (assignment.step === "slow") {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Expected after to start before slow finished")), 15000);
        afterStarted.then(() => { clearTimeout(timer); resolve(); });
      });
    }
    if (assignment.step === "after") releaseSlow();
    return replay(assignment, signal);
  };
  const res = await runWorkflow({ root, workflow: wf, bindings: BINDINGS, executor });
  assert.equal(res.status, "accepted");
  const order = (await events(res.runDir)).map((e) => `${e.type}:${e.attemptId ?? ""}`);
  assert.ok(
    order.indexOf("attempt.dispatched:after.a1") < order.indexOf("attempt.completed:slow.a1"),
    `after should start while slow is still running:\n${order.join("\n")}`,
  );
});

test("coven executor: prompt carries the contract and stream-json results are parsed", () => {
  const prompt = buildPrompt({
    runId: "run-x",
    workflow: "article-harness",
    workId: "review",
    attemptId: "review.a1",
    attempt: 1,
    step: "review",
    capability: "coordination",
    familiar: "nova",
    kind: "decide",
    instruction: "Decide.",
    inputs: { brief: "Audience: x" },
    allowedEffects: ["read the supplied inputs"],
  });
  assert.match(prompt, /"decision": "accept" \| "requestChanges"/);
  assert.match(prompt, /## Input: brief/);

  const jsonl = [
    '{"type":"system","subtype":"init"}',
    '{"type":"result","subtype":"success","is_error":false,"result":"hello"}',
  ].join("\n");
  assert.equal(extractResult(jsonl), "hello");
  assert.equal(extractResult('{"type":"result","is_error":true,"error":"boom"}'), null);
});

test("coven executor: a character split across stdout chunks arrives whole", async () => {
  const dir = await mkdtemp(join(tmpdir(), "article-harness-bin-"));
  const bin = join(dir, "fake-coven.mjs");
  const text = "it’s “quoted” — fine";
  // Stands in for `coven run`: records its arguments, then writes the result
  // line in two chunks that split the first three-byte character.
  await writeFile(
    bin,
    `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(join(dir, "argv.json"))}, JSON.stringify(process.argv.slice(2)));
const line = Buffer.from(JSON.stringify({ type: "result", is_error: false, result: ${JSON.stringify(text)} }) + "\\n");
const cut = line.indexOf(0xe2) + 1;
process.stdout.write(line.subarray(0, cut), () => setTimeout(() => process.stdout.write(line.subarray(cut)), 50));
`,
  );
  await chmod(bin, 0o755);

  const exec = new CovenExecutor({ harness: "claude", cwd: dir, bin });
  const out = await exec.execute(
    {
      runId: "run-x",
      workflow: "article-harness",
      workId: "draft",
      attemptId: "draft.a1",
      attempt: 1,
      step: "draft",
      capability: "editorial-writing",
      familiar: "charm",
      kind: "produce",
      instruction: "Write.",
      inputs: { brief: "Audience: x" },
      allowedEffects: ["read the supplied inputs"],
    },
    new AbortController().signal,
  );
  assert.equal(out.text, text);

  const argv = JSON.parse(await readFile(join(dir, "argv.json"), "utf8")) as string[];
  assert.deepEqual(argv.slice(0, 7), ["run", "claude", "--familiar", "charm", "--permission", "read-only", "--stream-json"]);
  assert.ok(argv.includes("--archive"));
  assert.equal(argv[argv.indexOf("--labels") + 1], "harness:article-harness,run:run-x,attempt:draft.a1");
  assert.match(argv.at(-1)!, /## Input: brief/);
});

// ---- decide-step wiring ---------------------------------------------------

test("preview names a decide step that is wired wrongly, and the runner refuses it before any work", async () => {
  const roster = parseRoster(ROSTER);
  const review = workflow.steps.review;
  const wire = (over: { export?: Record<string, string>; reads?: string[]; include?: string[]; returnTo?: string }): Workflow => ({
    ...workflow,
    steps: {
      ...workflow.steps,
      review: {
        ...review,
        reads: over.reads ?? review.reads,
        on: {
          accept: { export: over.export ?? review.on.accept.export },
          requestChanges: {
            ...review.on.requestChanges,
            include: over.include ?? review.on.requestChanges.include,
            returnTo: over.returnTo ?? review.on.requestChanges.returnTo,
          },
        },
      },
    },
  });
  const problemsOf = (wf: Workflow) => preview(wf, roster, { capabilities: BINDINGS }).problems.join("\n");
  const good = { "draft.md": "draft.output", "claims.json": "review.claims" };

  assert.equal(problemsOf(wire({})), "");
  assert.match(problemsOf(wire({ export: { ...good, "notes.md": "checkSources" } })), /export "notes.md" refers to "checkSources"/);
  assert.match(problemsOf(wire({ export: { ...good, "../notes.md": "checkSources.output" } })), /export name "..\/notes.md"/);
  assert.match(problemsOf(wire({ export: { ...good, "receipt.json": "checkSources.output" } })), /export name "receipt.json"/);
  assert.match(problemsOf(wire({ export: { "claims.json": "review.claims" } })), /exactly one export must carry "draft.output"/);
  assert.match(problemsOf(wire({ reads: ["brief", "rubric", "checkSources.output"] })), /does not read "draft.output"/);
  assert.match(problemsOf(wire({ reads: ["brief", "draft.output"], export: { ...good, "notes.md": "checkSources.output" } })), /exports "checkSources.output" without reading it/);
  assert.match(problemsOf(wire({ include: ["draft.output", "review.finding"] })), /include "review.finding"/);
  assert.match(problemsOf(wire({ returnTo: "rewrite" })), /returnTo "rewrite" is not a step/);

  const root = await scratchRoot();
  await assert.rejects(
    runWorkflow({
      root,
      workflow: wire({ export: { ...good, "notes.md": "checkSources" } }),
      bindings: BINDINGS,
      executor: await scripted("desktop", root),
    }),
    /workflow cannot run: review: export "notes.md" refers to "checkSources"/,
  );
  assert.equal(await exists(join(root, "runs")), false);
});

test("a revision re-runs every step that read the old draft, and the receipt names the exported draft", async () => {
  const root = await scratchRoot();
  const line = "To recover a draft on desktop, reopen the editor and choose Recover draft.";
  const wf: Workflow = {
    ...workflow,
    steps: {
      draft: { capability: "editorial-writing", reads: ["brief"], produce: "draft" },
      polish: { capability: "editorial-writing", reads: ["draft.output"], produce: "polish" },
      review: {
        capability: "coordination",
        reads: ["draft.output", "polish.output"],
        decide: "decide",
        on: {
          accept: { export: { "note.md": "draft.output", "polished.md": "polish.output", "claims.json": "review.claims" } },
          requestChanges: { returnTo: "draft", include: ["review.findings"], then: "review", maxRevisions: 1, onLimit: "needs-operator" },
        },
      },
    },
  };
  const trace: Trace = {
    steps: {
      draft: [{ output: "Recover your draft on any device." }, { output: line }],
      polish: [{ output: "polished: any device" }, { output: `polished: ${line}` }],
      review: [
        { output: { decision: "requestChanges", findings: ["Mobile recovery is only planned."], claims: [] } },
        { output: { decision: "accept", findings: [], claims: [{ text: line, sourceId: "desktop-release", quote: line }] } },
      ],
    },
  };
  const exec = new ScriptedExecutor(trace, root);
  const res = await runWorkflow({ root, workflow: wf, bindings: BINDINGS, executor: exec });
  assert.equal(res.status, "accepted");
  assert.deepEqual(
    exec.calls.map((c) => c.attemptId),
    ["draft.a1", "polish.a1", "review.a1", "draft.a2", "polish.a2", "review.a2"],
  );
  assert.equal(await readFile(join(res.runDir, "polished.md"), "utf8"), `polished: ${line}`);
  const receipt = JSON.parse(await readFile(join(res.runDir, "receipt.json"), "utf8"));
  assert.equal(receipt.accepted.artifact, "note.md");
  assert.equal(receipt.accepted.attemptId, "draft.a2");
});

// ---- one process per run --------------------------------------------------

/** A run that died at its first review, ready to be resumed. */
async function interruptedRun() {
  const root = await scratchRoot();
  const trace = await loadTrace("desktop");
  const killed: Trace = structuredClone(trace);
  killed.steps.review = [{ fail: "killed" }];
  const first = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: new ScriptedExecutor(killed, root) });
  assert.equal(first.status, "interrupted");
  const finishing: Trace = structuredClone(trace);
  finishing.steps.review = [{ fail: "unused" }, trace.steps.review[0], trace.steps.review[1]];
  const resume = (over: Partial<Parameters<typeof runWorkflow>[0]> = {}) =>
    runWorkflow({
      root,
      workflow,
      bindings: BINDINGS,
      executor: new ScriptedExecutor(finishing, root),
      resume: first.runId,
      ...over,
    });
  return { root, first, journal: join(first.runDir, "events.jsonl"), lock: join(first.runDir, "run.lock"), resume };
}

test("a run that another live process holds cannot be resumed", async () => {
  const run = await interruptedRun();
  assert.equal(await exists(run.lock), false, "a finished process leaves no lock behind");
  const before = await readFile(run.journal, "utf8");

  await writeFile(run.lock, JSON.stringify({ pid: process.pid }) + "\n");
  await assert.rejects(run.resume(), new RegExp(`already being worked on by process ${process.pid}`));
  assert.equal(await readFile(run.journal, "utf8"), before);
  assert.equal(await exists(run.lock), true, "the holder's lock is left alone");
});

test("a lock left by a dead process is taken over, and the journal says so", async () => {
  const run = await interruptedRun();
  const dead = spawnSync(process.execPath, ["-e", ""]).pid;
  await writeFile(run.lock, JSON.stringify({ pid: dead }) + "\n");

  const resumed = await run.resume();
  assert.equal(resumed.status, "accepted");
  const takeover = (await events(run.first.runDir)).find((e) => e.type === "run.lock-taken-over");
  assert.equal(takeover.stalePid, dead);
  assert.equal(await exists(run.lock), false);
});

test("a run id names one run: it cannot be started twice, and it must be a plain name", async () => {
  const root = await scratchRoot();
  const start = (runId: string) =>
    scripted("desktop", root).then((executor) => runWorkflow({ root, workflow, bindings: BINDINGS, executor, runId }));

  assert.equal((await start("mine")).status, "accepted");
  await assert.rejects(start("mine"), /mine: this run already exists/);
  assert.equal((await events(join(root, "runs", "mine"))).filter((e) => e.type === "run.started").length, 1);

  for (const bad of [".", "..", "a/b", ".hidden", ""]) {
    await assert.rejects(start(bad), /invalid run id/, `"${bad}" should be refused`);
  }
  await assert.rejects(
    runWorkflow({ root, workflow, bindings: BINDINGS, executor: await scripted("desktop", root), resume: "never-started" }),
    /never-started: no such run/,
  );
});

// ---- the deadline, and the operator's extension -----------------------------

/** Move a run's start into the past, so its deadline has gone by. */
async function ageRun(journal: string, ms: number) {
  const lines = (await readFile(journal, "utf8")).split("\n");
  const started = JSON.parse(lines[0]);
  started.t = new Date(Date.parse(started.t) - ms).toISOString();
  await writeFile(journal, [JSON.stringify(started), ...lines.slice(1)].join("\n"));
}

test("resuming after the deadline changes nothing until the operator extends it", async () => {
  const run = await interruptedRun();
  await ageRun(run.journal, 60 * 60 * 1000);
  const before = await readFile(run.journal, "utf8");

  await assert.rejects(run.resume(), /deadline passed at .*--extend-deadline <minutes>/);
  assert.equal(await readFile(run.journal, "utf8"), before, "a refused resume must not end the run");
  await assert.rejects(run.resume({ extendDeadlineMs: 0 }), /extendDeadlineMs must be a positive number/);

  const resumed = await run.resume({ extendDeadlineMs: 60_000 });
  assert.equal(resumed.status, "accepted");
  const types = (await events(run.first.runDir)).map((e) => e.type);
  assert.ok(types.indexOf("run.deadline-extended") > -1);
  assert.ok(types.indexOf("run.deadline-extended") < types.indexOf("run.resumed"));
});

test("an extension reopens a run that ended on its deadline, but not a cancelled one", async () => {
  const root = await scratchRoot();
  const hung = await loadTrace("desktop");
  hung.steps.draft[0].delayMs = 5000;
  const wf: Workflow = { ...workflow, limits: { ...workflow.limits, deadlineMs: 150 } };
  const first = await runWorkflow({ root, workflow: wf, bindings: BINDINGS, executor: new ScriptedExecutor(hung, root) });
  assert.equal(first.status, "needs-operator");
  const resume = (extendDeadlineMs?: number) =>
    scripted("desktop", root).then((executor) =>
      runWorkflow({ root, workflow: wf, bindings: BINDINGS, executor, resume: first.runId, extendDeadlineMs }),
    );

  // Without an extension the run stays where it ended.
  assert.equal((await resume()).status, "needs-operator");
  const reopened = await resume(60_000);
  assert.equal(reopened.status, "accepted");
  assert.equal((await events(first.runDir)).filter((e) => e.type === "run.accepted").length, 1);

  // Cancelling is the operator's decision; more time does not undo it.
  const controller = new AbortController();
  const slow = await loadTrace("desktop");
  slow.steps.checkSources[0].delayMs = 500;
  slow.steps.draft[0].delayMs = 500;
  setTimeout(() => controller.abort(), 50);
  const cancelled = await runWorkflow({
    root,
    workflow,
    bindings: BINDINGS,
    executor: new ScriptedExecutor(slow, root),
    signal: controller.signal,
  });
  assert.equal(cancelled.status, "cancelled");
  const again = await runWorkflow({
    root,
    workflow,
    bindings: BINDINGS,
    executor: await scripted("desktop", root),
    resume: cancelled.runId,
    extendDeadlineMs: 60_000,
  });
  assert.equal(again.status, "cancelled");
  assert.ok(!(await events(cancelled.runDir)).some((e) => e.type === "run.deadline-extended"));
});

// ---- exports appear only after the commit point ------------------------------

test("exports are staged, committed by run.accepted, and only then moved into the run folder", async () => {
  const root = await scratchRoot();
  const runDir = join(root, "runs", "staged-run");
  // Block the last move: a folder already sits where receipt.json belongs.
  // The process "dies" after the commit, part-way through moving the exports.
  await mkdir(join(runDir, "receipt.json", "in-the-way"), { recursive: true });

  await assert.rejects(
    runWorkflow({ root, workflow, bindings: BINDINGS, executor: await scripted("desktop", root), runId: "staged-run" }),
  );
  const evs = await events(runDir);
  assert.equal(evs.at(-1).type, "run.accepted", "the commit is journaled before any export is moved");
  assert.deepEqual(Object.keys(evs.at(-1).files).sort(), ["brief.md", "claims.json", "draft.md", "receipt.json"]);
  assert.equal(JSON.parse(await readFile(join(runDir, ".staged", "receipt.json"), "utf8")).status, "accepted");

  // Resuming the accepted run finishes the move, and nothing else.
  await rm(join(runDir, "receipt.json"), { recursive: true });
  const resumed = await runWorkflow({
    root,
    workflow,
    bindings: BINDINGS,
    executor: await scripted("desktop", root),
    resume: "staged-run",
  });
  assert.equal(resumed.status, "accepted");
  for (const file of ["brief.md", "claims.json", "draft.md", "receipt.json"]) {
    assert.equal(await exists(join(runDir, file)), true, file);
  }
  assert.equal(await exists(join(runDir, ".staged")), false);
  assert.equal((await events(runDir)).length, evs.length, "finishing the move journals nothing");
});

test("accepted resume checks already moved exports and the complete commit before returning", async () => {
  const root = await scratchRoot();
  const executor = await scripted("desktop", root);
  const options = { root, workflow, bindings: BINDINGS, executor };
  const { runId, runDir } = await runWorkflow(options);
  const resume = () => runWorkflow({ ...options, resume: runId });
  const journal = join(runDir, "events.jsonl");
  const original = await readFile(journal, "utf8");
  const draft = join(runDir, "draft.md");
  const bytes = await readFile(draft);
  await writeFile(draft, "changed");
  await assert.rejects(resume(), /draft\.md.*digest/);
  assert.equal(await readFile(draft, "utf8"), "changed");
  await writeFile(draft, bytes);
  const receipt = join(runDir, "receipt.json");
  await rename(receipt, receipt + ".saved");
  await assert.rejects(resume(), /receipt\.json/);
  await rename(receipt + ".saved", receipt);
  assert.equal(await readFile(journal, "utf8"), original);
  const rows = await events(runDir);
  const commit = rows.at(-1);
  const attempt = commit.artifactAttempt;
  commit.artifactAttempt = "draft.a1";
  await writeFile(journal, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  await assert.rejects(resume(), /manifest/);
  commit.artifactAttempt = attempt;
  delete rows.at(-1).files["claims.json"];
  await writeFile(journal, rows.map(row => JSON.stringify(row)).join("\n") + "\n");
  await assert.rejects(resume(), /manifest/);
  await writeFile(journal, original);
  assert.equal((await resume()).status, "accepted");
  assert.equal(await readFile(journal, "utf8"), original);
});

test("a crash before run.accepted leaves nothing that looks accepted, and resume redoes the acceptance", async () => {
  const root = await scratchRoot();
  const first = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: await scripted("desktop", root) });
  assert.equal(await exists(join(first.runDir, ".staged")), false);

  // Rebuild the state a kill between staging and the commit leaves behind.
  const journal = join(first.runDir, "events.jsonl");
  const kept = (await readFile(journal, "utf8")).split("\n").filter((l) => l && !l.includes('"run.accepted"'));
  await writeFile(journal, kept.join("\n") + "\n");
  await mkdir(join(first.runDir, ".staged"));
  for (const file of ["brief.md", "claims.json", "draft.md", "receipt.json"]) {
    await rename(join(first.runDir, file), join(first.runDir, ".staged", file));
  }
  await writeFile(join(first.runDir, ".staged", "receipt.json"), "left over from the killed process");

  const resumed = await runWorkflow({
    root,
    workflow,
    bindings: BINDINGS,
    executor: await scripted("desktop", root),
    resume: first.runId,
  });
  assert.equal(resumed.status, "accepted");
  assert.equal((await events(first.runDir)).filter((e) => e.type === "run.accepted").length, 1);
  assert.equal(JSON.parse(await readFile(join(first.runDir, "receipt.json"), "utf8")).accepted.attemptId, "draft.a2");
  assert.equal(await exists(join(first.runDir, ".staged")), false);
});

test("coven executor: a prompt too large for one argument is refused before coven is started", async () => {
  const exec = new CovenExecutor({ harness: "claude", cwd: tmpdir(), bin: join(tmpdir(), "no-such-coven-binary") });
  await assert.rejects(
    exec.execute(
      {
        runId: "run-x",
        workflow: "article-harness",
        workId: "draft",
        attemptId: "draft.a1",
        attempt: 1,
        step: "draft",
        capability: "editorial-writing",
        familiar: "charm",
        kind: "produce",
        instruction: "Write.",
        inputs: { "source:big": "x".repeat(MAX_PROMPT_BYTES) },
        allowedEffects: [],
      },
      new AbortController().signal,
    ),
    /draft\.a1: the prompt is \d+ bytes, over the 120000-byte limit/,
  );
});

test("the roster parser reads comments, single-quoted strings and escapes the way TOML means them", () => {
  const roster = parseRoster(`
[[familiar]]   # the orchestrator
id = "nova" # bound to coordination
display_name = "No\\"va"
role = "Queen # Orchestrator"

[[ familiar ]]
id = 'sage'
display_name = 'C:\\sage'

[settings]
id = "not-a-familiar"
`);
  assert.deepEqual(roster, [
    { id: "nova", displayName: 'No"va', role: "Queen # Orchestrator" },
    { id: "sage", displayName: "C:\\sage", role: undefined },
  ]);
});

test("normalized engine output needs successful terminal evidence", async () => {
  const raw = await readFile(new URL("../fixtures/coven/basic.stream.jsonl", import.meta.url), "utf8");
  const frames = raw.trim().split("\n");
  const assistant = JSON.parse(frames[1]);
  assert.deepEqual(parseCovenResult(raw), {text: assistant.message.content[0].text, sessionId: "fixture-session"});
  const partial = frames.slice(0, -1).join("\n");
  assert.equal(parseCovenResult(partial), null);
  assert.equal(parseCovenResult(partial + '\n{"type":"result","is_error":true}'), null);
  assert.equal(parseCovenResult('{"type":"output","text":"terminal noise"}\n' + frames[2]), null);
});

test("Coven's status-only trailer confirms the native result for the same session", () => {
  const result = {type:"result", subtype:"success", session_id:"s1", is_error:false};
  const stream = (trailer: unknown) => [JSON.stringify({...result, result:"response"}), JSON.stringify(trailer)].join("\n");
  assert.deepEqual(parseCovenResult(stream(result)), {text:"response", sessionId:"s1"});
  assert.equal(parseCovenResult(stream({...result, is_error:true})), null);
  assert.equal(parseCovenResult(stream({...result, session_id:"s2"})), null);
  assert.equal(parseCovenResult(stream({...result, result:"different turn"})), null);
});

test("text-only runs need a native plan confirmation with no available tools", () => {
  const init = {type:"system", subtype:"init", tools:[], permissionMode:"plan", session_id:"s1"};
  const end = {type:"result", subtype:"success", result:"report", session_id:"s1"};
  const stream = (...frames: unknown[]) => frames.map(f => JSON.stringify(f)).join("\n");
  assert.equal(parseCovenResult(stream(init, end), true)?.text, "report");
  assert.equal(parseCovenResult(stream(end), true), null);
  assert.equal(parseCovenResult(stream({...init, tools:["Write"]}, end), true), null);
  assert.equal(parseCovenResult(stream({...init, permissionMode:"default"}, end), true), null);
});
