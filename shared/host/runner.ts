import { matchesNative } from "./qualification.ts";
// The starter host: schedules steps, versions outputs by attempt, journals
// every transition, and records acceptance only after mechanical checks pass.
//
// Durability model: runs/<run-id>/events.jsonl is append-only. Inputs are
// snapshotted at start, and attempt outputs are stored by attempt ID, so a run
// can be resumed by replaying its journal. In a full Coven deployment the
// daemon ledger is the execution record of authority; this journal is the
// starter's local, inspectable export.
import { appendFile, copyFile, lstat, mkdir, readFile, rename, rm, truncate, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { parseDecision, sha256, workflowDigest } from "./validate.ts";
import { planWaves, reviewedExport, validateWorkflow } from "./bindings.ts";
import { isDecideStep } from "./types.ts";
import type {
  Assignment,
  AttemptRecord,
  AcceptancePolicy,
  Decision,
  DecideStep,
  Executor,
  RunResult,
  RunStatus,
  Workflow,
} from "./types.ts";

export interface RunOptions {
  /** Directory the workflow's input paths are relative to. */
  root: string;
  workflow: Workflow;
  policy: AcceptancePolicy;
  /** Capability -> familiar id, already validated by preview(). */
  bindings: Record<string, string>;
  executor: Executor;
  runsDir?: string;
  signal?: AbortSignal;
  /** Resume an existing run instead of starting a new one. */
  resume?: string;
  /**
   * Only with `resume`: the operator grants the run this much more time,
   * counted from now. Without it a run past its deadline cannot be resumed.
   */
  extendDeadlineMs?: number;
  runId?: string;
}

export type Event = { t: string; type: string } & Record<string, unknown>;

interface State {
  outputs: Map<string, { attemptId: string; content: string }>;
  attemptCounts: Map<string, number>;
  attempts: Map<string, AttemptRecord>;
  decided: Set<string>;
  revisions: Map<string, number>;
  extra: Map<string, Record<string, string>>;
  terminal?: { status: RunStatus; reason?: string; cause?: string };
}

const EFFECTS = ["read the supplied inputs", "return text to the host"];

export function newRunId(): string {
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return `run-${stamp}-${randomBytes(3).toString("hex")}`;
}

function emptyState(): State {
  return {
    outputs: new Map(),
    attemptCounts: new Map(),
    attempts: new Map(),
    decided: new Set(),
    revisions: new Map(),
    extra: new Map(),
  };
}

/** A run id is a plain folder name: it starts with a letter or digit, so "." and ".." are out. */
export function assertRunId(id: string): string {
  if (!/^[A-Za-z0-9][\w.-]*$/.test(id) || id.includes("..")) throw new Error(`invalid run id "${id}"`);
  return id;
}

export async function runWorkflow(opts: RunOptions): Promise<RunResult> {
  const wf = opts.workflow;
  planWaves(wf); // refuse a workflow whose reads can never be satisfied
  const wiring = validateWorkflow(wf);
  if (wiring.length) throw new Error(`workflow cannot run: ${wiring.join(" ")}`);
  const extend = opts.extendDeadlineMs;
  if (extend !== undefined) {
    if (!opts.resume) throw new Error("extendDeadlineMs only applies to a resume");
    if (!Number.isFinite(extend) || extend <= 0) throw new Error("extendDeadlineMs must be a positive number");
  }
  const runId = assertRunId(opts.resume ?? opts.runId ?? newRunId());
  const runDir = join(opts.runsDir ?? join(opts.root, "runs"), runId);
  if (!opts.resume) await mkdir(runDir, { recursive: true });

  // One process works on a run at a time. Two would interleave their appends,
  // reuse attempt ids, and could each record an acceptance.
  const staleLock = await acquireLock(runDir, runId);
  try {
    return await workOn(opts, runId, runDir, staleLock);
  } finally {
    await rm(join(runDir, LOCK), { force: true });
  }
}

const LOCK = "run.lock";

/**
 * Take the run's lock, or throw if a live process holds it. Returns the pid of
 * a dead holder whose lock was taken over. The lock is advisory and local to
 * one machine: it stops the ordinary mistake of resuming a run twice, not a
 * deliberate race.
 */
async function acquireLock(runDir: string, runId: string): Promise<number | undefined> {
  const path = join(runDir, LOCK);
  const mine = JSON.stringify({ pid: process.pid, since: new Date().toISOString() }) + "\n";
  let stale: number | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(path, mine, { flag: "wx" });
      return stale;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") throw new Error(`${runId}: no such run`);
      if (code !== "EEXIST") throw err;
    }
    let holder = NaN;
    try {
      holder = Number(JSON.parse(await readFile(path, "utf8")).pid);
    } catch {
      // An unreadable lock has no owner to wait for.
    }
    if (Number.isInteger(holder) && isAlive(holder)) break;
    stale = Number.isInteger(holder) ? holder : -1;
    await rm(path, { force: true });
  }
  const holder = await readFile(path, "utf8").then((t) => JSON.parse(t).pid, () => "another process");
  throw new Error(
    `${runId}: already being worked on by process ${holder}. Wait for it to finish or stop it. ` +
      `If that process has nothing to do with this run, delete ${path}.`,
  );
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function workOn(
  opts: RunOptions,
  runId: string,
  runDir: string,
  staleLock: number | undefined,
): Promise<RunResult> {
  const wf = opts.workflow;
  const preflight = opts.executor.preflight;
  const journal = join(runDir, "events.jsonl");
  const signal = opts.signal ?? new AbortController().signal;
  const paths = wf.inputs;
  const digest = workflowDigest({workflow: wf, policy: opts.policy.version});
  const state = emptyState();

  // Appends are queued, so events reach the journal in the order they were
  // emitted even when steps run in parallel. Two concurrent appendFile calls
  // can otherwise finish in either order.
  let lastWrite: Promise<unknown> = Promise.resolve();
  const emit = (type: string, data: Record<string, unknown> = {}): Promise<Event> => {
    const ev: Event = { t: new Date().toISOString(), type, ...data };
    const write = lastWrite.then(() => appendFile(journal, JSON.stringify(ev) + "\n"));
    lastWrite = write.catch(() => {});
    return write.then(() => ev);
  };

  // ---- start or resume -------------------------------------------------
  let startedAt: string;
  const inputs: Record<string, string> = {};
  // The budget a run started with is journaled, so editing the workflow
  // cannot change the deadline of a run that already exists.
  let deadlineMs = wf.limits.deadlineMs;
  let deadline: number;
  if (opts.resume) {
    const journalText = await readFile(journal, "utf8");
    const events = parseJournal(journalText);
    const commitIndex = events.findIndex(e => e.type === "run.accepted");
    if (commitIndex >= 0) {
      // An unrelated parallel attempt can settle after the receipt is committed.
      const conflict = events.some((e, i) => i > commitIndex
        ? !["attempt.completed", "attempt.failed"].includes(e.type)
        : e.type === "run.cancelled" || e.type === "acceptance.refused" ||
          (e.type === "run.needs-operator" && e.cause !== "deadline"));
      if (conflict) throw new Error("Conflicting history for run.accepted");
    }
    const started = events.find((e) => e.type === "run.started");
    if (!started) throw new Error(`${runId}: journal has no run.started event`);
    startedAt = started.t;
    // A run is finished by the executor and under the workflow it began with.
    // Otherwise a live run could be resumed, and accepted, from recorded fixtures.
    if (started.executor !== opts.executor.name) {
      throw new Error(
        `${runId}: this run started with executor "${started.executor}" and cannot be resumed with "${opts.executor.name}". ` +
          "Resume with the executor it started with, or start a new run.",
      );
    }
    if (typeof started.workflowDigest !== "string" || typeof started.deadlineMs !== "number") {
      throw new Error(
        `${runId}: the journal records no workflow digest, so the run was started by an older version of this starter and cannot be checked. Start a new run.`,
      );
    }
    if (started.workflowDigest !== digest && started.workflowDigest !== opts.policy.legacyDigest?.(wf)) {
      throw new Error(`${runId}: the workflow changed since the run started. Restore src/workflow.ts or start a new run.`);
    }
    deadlineMs = started.deadlineMs;
    // Resumed work goes to the familiars the run started with, or nowhere.
    const was = started.bindings as Record<string, string>;
    const drift = Object.keys({ ...was, ...opts.bindings }).filter((k) => was[k] !== opts.bindings[k]);
    if (drift.length) {
      throw new Error(
        `${runId}: bindings changed since the run started (${drift
          .map((k) => `${k}: ${was[k] ?? "none"} -> ${opts.bindings[k] ?? "none"}`)
          .join(", ")}). Restore coven.bindings.json or start a new run.`,
      );
    }
    if ("preflight" in started || "runtimeDigest" in started) {
      if (!preflight || !started.preflight || workflowDigest(started.preflight) !== started.runtimeDigest ||
          workflowDigest(preflight) !== started.runtimeDigest) {
        throw new Error("Runtime changed. Restore the original CLI, backend and manifest or start a new run.");
      }
    }
    // Check the complete snapshot before replay can lead to promotion or
    // recovery writes. Keep these same contents for any resumed work.
    const recorded = started.inputs;
    if (!recorded || typeof recorded !== "object" || Array.isArray(recorded)) {
      throw new Error(`${runId}: invalid input digest manifest`);
    }
    for (const name of Object.keys(recorded)) {
      if (!Object.hasOwn(paths, name)) throw new Error(`${runId}: unexpected input digest in journal`);
    }
    for (const [name, rel] of Object.entries(paths)) {
      if (!Object.hasOwn(recorded, name)) throw new Error(`${runId}: missing input digest for "${name}"`);
      try {
        inputs[name] = await readFile(join(runDir, "inputs", rel), "utf8");
      } catch {
        throw new Error(`${runId}: input snapshot "${name}" is missing or unreadable`);
      }
      if (sha256(inputs[name]) !== (recorded as Record<string, unknown>)[name]) {
        throw new Error(`${runId}: input snapshot "${name}" does not match its journaled digest`);
      }
    }
    await replay(events, state, runDir, wf);
    if (preflight && started.preflight) {
      for (const attempt of state.attempts.values()) {
        if (attempt.status === "completed" && !matchesNative(preflight, attempt.nativeRuntime)) {
          throw new Error("Stored native runtime evidence disagrees with preflight");
        }
      }
    }
    if (state.terminal?.status === "accepted") {
      // The commit is journaled; a process that died while moving the exports is finished here.
      const commits = events.filter((e) => e.type === "run.accepted");
      const [accepted] = commits;
      const reviewer = state.attempts.get(accepted.acceptance as string);
      const step = reviewer && wf.steps[reviewer.step];
      if (commits.length !== 1 || !step || !isDecideStep(step) || reviewer?.status !== "completed") {
        throw new Error("Expected one run.accepted with a completed reviewer");
      }
      const files = accepted.files as Record<string, string>;
      const expected = [...Object.keys(step.on.accept.export), ...Object.keys(wf.inputExports ?? {}), "receipt.json"];
      const producer = step.on.requestChanges.returnTo;
      const reviewed = state.outputs.get(producer);
      const decision = events.findLast(e => e.type === "review.decided" && e.attemptId === accepted.acceptance);
      const output = state.outputs.get(reviewer.step);
      if (decision?.decision !== "accept" || decision.reviewed !== reviewed?.attemptId ||
          !output || output.attemptId !== accepted.acceptance || parseDecision(output.content).decision !== "accept") {
        throw new Error("Missing or stale approval for run.accepted");
      }
      if (!files || Object.keys(files).length !== expected.length ||
          expected.some(file => !Object.hasOwn(files, file)) ||
          !reviewed || reviewed.attemptId !== accepted.artifactAttempt ||
          sha256(reviewed.content) !== accepted.artifactSha256 ||
          reviewer.read[producer + ".output"] !== accepted.artifactSha256 ||
          files[reviewedExport(step)!] !== accepted.artifactSha256) {
        throw new Error("Invalid run.accepted export manifest");
      }
      await promote(runDir, files);
    }
    // More time reopens a run that ended on its deadline. Any other ending stands.
    const reopen = opts.extendDeadlineMs !== undefined && state.terminal?.cause === "deadline";
    if (state.terminal && state.terminal.status !== "interrupted" && !reopen) {
      return result(runId, runDir, state.terminal.status, state, state.terminal.reason);
    }
    if (preflight && !started.preflight) {
      throw new Error("This legacy run has no runtime evidence. Start a new run to use the selected runtime.");
    }
    // The budget belongs to the run. Past it, only the operator can add time,
    // and a resume without that changes nothing: the run stays resumable.
    const extended = events.findLast((e) => e.type === "run.deadline-extended");
    deadline = extended ? Date.parse(extended.deadline as string) : Date.parse(startedAt) + deadlineMs;
    if (opts.extendDeadlineMs === undefined && Date.now() > deadline) {
      throw new Error(
        `${runId}: the run's deadline passed at ${new Date(deadline).toISOString()}. ` +
          "Resume with --extend-deadline <minutes> to give it more time, or start a new run.",
      );
    }
    state.terminal = undefined;
    const droppedTail = await repairTail(journal, journalText);
    if (staleLock !== undefined) await emit("run.lock-taken-over", { stalePid: staleLock });
    if (opts.extendDeadlineMs !== undefined) {
      deadline = Date.now() + opts.extendDeadlineMs;
      await emit("run.deadline-extended", {
        deadline: new Date(deadline).toISOString(),
        byMs: opts.extendDeadlineMs,
      });
    }
    for (const a of state.attempts.values()) {
      if (a.status === "dispatched") {
        a.status = "abandoned";
        await emit("attempt.abandoned", {
          attemptId: a.attemptId,
          reason: "no completion recorded; assignment had no external effects, so it is redispatched",
        });
      }
    }
    await emit("run.resumed", {
      reused: [...state.outputs.values()].map((o) => o.attemptId),
      ...(droppedTail === undefined ? {} : { droppedTail }),
    });
  } else {
    if (await readFile(journal).then(() => true, () => false)) {
      throw new Error(`${runId}: this run already exists. Resume it, or start a run under a new id.`);
    }
    await mkdir(join(runDir, "inputs"), { recursive: true });
    await mkdir(join(runDir, "attempts"), { recursive: true });
    const digests: Record<string, string> = {};
    for (const [name, rel] of Object.entries(paths)) {
      const dest = join(runDir, "inputs", rel);
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(join(opts.root, rel), dest);
      inputs[name] = await readFile(dest, "utf8");
      digests[name] = sha256(inputs[name]);
    }
    startedAt = (
      await emit("run.started", {
        runId,
        workflow: wf.name,
        workflowDigest: digest,
        preflight, runtimeDigest: preflight ? workflowDigest(preflight) : undefined,
        deadlineMs,
        executor: opts.executor.name,
        bindings: opts.bindings,
        inputs: digests,
      })
    ).t;
    deadline = Date.parse(startedAt) + deadlineMs;
  }

  // The time budget belongs to the run, not to each process that works on it.
  // (A timer cannot be set further ahead than 2^31-1 ms; the loop checks the clock too.)
  const deadlineSignal = AbortSignal.timeout(Math.min(2 ** 31 - 1, Math.max(0, deadline - Date.now())));
  const attemptSignal = AbortSignal.any([signal, deadlineSignal]);

  // ---- main loop -------------------------------------------------------
  // Pipelined: a step starts as soon as its reads are satisfied and a
  // concurrency slot is free. Work in flight always settles (and is
  // journaled) before the run takes a terminal state.
  const inFlight = new Map<string, Promise<{ id: string; ok: boolean; error?: unknown }>>();
  let failure: { error: unknown } | undefined;
  const settle = async () => {
    await Promise.all(inFlight.values());
    inFlight.clear();
  };

  while (!state.terminal) {
    if (signal.aborted || Date.now() > deadline || deadlineSignal.aborted || failure) {
      const hadWork = inFlight.size > 0 || failure !== undefined;
      await settle();
      if (signal.aborted) {
        const reason = hadWork ? "operator cancelled with work in flight" : "operator cancelled";
        await emit("run.cancelled", { reason });
        state.terminal = { status: "cancelled", reason: "operator cancelled" };
      } else if (Date.now() > deadline || deadlineSignal.aborted) {
        const reason = hadWork ? "run deadline exceeded with work in flight" : "run deadline exceeded";
        await emit("run.needs-operator", { reason, cause: "deadline" });
        state.terminal = { status: "needs-operator", reason: "run deadline exceeded", cause: "deadline" };
      } else {
        const err = failure!.error as Error | undefined;
        const reason = String(err?.message ?? err);
        await emit("run.interrupted", { reason, resume: `run --resume ${runId}` });
        state.terminal = { status: "interrupted", reason };
      }
      break;
    }

    // Apply any decision that has been produced but not yet acted on.
    let decidedNow = false;
    for (const [id, step] of Object.entries(wf.steps)) {
      if (!isDecideStep(step)) continue;
      const out = state.outputs.get(id);
      if (!out || state.decided.has(out.attemptId)) continue;
      await decide(id, step, out);
      decidedNow = true;
      if (state.terminal) break;
    }
    if (state.terminal) break;
    if (decidedNow) continue;

    const slots = Math.max(1, wf.limits.concurrency) - inFlight.size;
    const ready = Object.keys(wf.steps).filter(
      (id) => !state.outputs.has(id) && !inFlight.has(id) && readsSatisfied(id),
    );
    for (const id of ready.slice(0, Math.max(0, slots))) {
      inFlight.set(
        id,
        dispatch(id).then(
          () => ({ id, ok: true }),
          (error) => ({ id, ok: false, error }),
        ),
      );
    }
    if (inFlight.size === 0) {
      await emit("run.needs-operator", { reason: "no step is ready and no decision is pending" });
      state.terminal = { status: "needs-operator", reason: "workflow stalled" };
      break;
    }

    const done = await Promise.race(inFlight.values());
    inFlight.delete(done.id);
    if (!done.ok && !failure) failure = { error: done.error };
  }
  await settle();

  return result(runId, runDir, state.terminal!.status, state, state.terminal!.reason);

  // ---- helpers (closures over run state) -------------------------------
  function readsSatisfied(id: string): boolean {
    return wf.steps[id].reads.every((r) => {
      if (r.endsWith(".output")) return state.outputs.has(r.slice(0, -".output".length));
      return Object.hasOwn(inputs, r) || Object.hasOwn(wf.groups ?? {}, r);
    });
  }

  function gatherReads(id: string): Record<string, string> {
    const got: Record<string, string> = {};
    for (const r of wf.steps[id].reads) {
      if (wf.groups && Object.hasOwn(wf.groups, r)) {
        for (const key of wf.groups[r]) got[key] = inputs[key];
      } else if (r.endsWith(".output")) {
        got[r] = state.outputs.get(r.slice(0, -".output".length))!.content;
      } else {
        got[r] = inputs[r];
      }
    }
    return { ...got, ...(state.extra.get(id) ?? {}) };
  }

  async function dispatch(id: string): Promise<void> {
    const step = wf.steps[id];
    const n = (state.attemptCounts.get(id) ?? 0) + 1;
    state.attemptCounts.set(id, n);
    const attemptId = `${id}.a${n}`;
    const familiar = opts.bindings[step.capability];
    const read = gatherReads(id);
    const readDigests = Object.fromEntries(Object.entries(read).map(([k, v]) => [k, sha256(v)]));
    const rec: AttemptRecord = { attemptId, step: id, familiar, read: readDigests, status: "dispatched" };
    state.attempts.set(attemptId, rec);
    await emit("attempt.dispatched", { attemptId, step: id, familiar, read: readDigests });

    const assignment: Assignment = {
      runId,
      workflow: wf.name,
      workId: id,
      attemptId,
      attempt: n,
      step: id,
      capability: step.capability,
      familiar,
      kind: isDecideStep(step) ? "decide" : "produce",
      instruction: isDecideStep(step) ? [step.decide, opts.policy.decisionInstructions].filter(Boolean).join("\n") : step.produce,
      inputs: read,
      allowedEffects: EFFECTS,
    };
    try {
      const result = await opts.executor.execute(assignment, attemptSignal);
      const output = typeof result === "string" ? result : result.text;
      if (typeof result !== "string") {
        rec.sessionId = result.sessionId;
        rec.backendSessionId = result.backendSessionId;
        rec.nativeRuntime = result.nativeRuntime;
      }
      await writeFile(join(runDir, "attempts", `${attemptId}.out`), output);
      rec.status = "completed";
      rec.outputDigest = sha256(output);
      state.outputs.set(id, { attemptId, content: output });
      await emit("attempt.completed", { attemptId, outputDigest: rec.outputDigest, sessionId: rec.sessionId, backendSessionId: rec.backendSessionId, nativeRuntime: rec.nativeRuntime });
    } catch (err) {
      rec.status = "failed";
      await emit("attempt.failed", { attemptId, error: String((err as Error)?.message ?? err) });
      throw err;
    }
  }

  async function decide(id: string, step: DecideStep, out: { attemptId: string; content: string }) {
    const rc = step.on.requestChanges;
    const reviewed = state.outputs.get(rc.returnTo);
    let d;
    try {
      d = parseDecision(out.content);
      opts.policy.validateDecision?.(d);
    } catch (err) {
      const reason = `${out.attemptId}: ${(err as Error).message}`;
      state.decided.add(out.attemptId);
      await emit("acceptance.refused", { attemptId: out.attemptId, problems: [reason] });
      await emit("run.needs-operator", { reason });
      state.terminal = { status: "needs-operator", reason };
      return;
    }

    if (d.decision === "requestChanges") {
      const used = state.revisions.get(id) ?? 0;
      if (used >= rc.maxRevisions) {
        state.decided.add(out.attemptId);
        const reason = `revision limit (${rc.maxRevisions}) reached with findings unresolved`;
        await emit("review.decided", {
          attemptId: out.attemptId,
          decision: d.decision,
          findings: d.findings,
          reviewed: reviewed?.attemptId,
        });
        await emit("run.needs-operator", { reason, findings: d.findings });
        state.terminal = { status: rc.onLimit, reason };
        return;
      }
      const include: Record<string, string> = {};
      for (const name of rc.include) {
        if (name === `${id}.findings`) include[`revision:${name}`] = d.findings.map((f) => `- ${f}`).join("\n");
        else if (name.endsWith(".output")) {
          const o = state.outputs.get(name.slice(0, -".output".length));
          if (o) include[`revision:${name}`] = o.content;
        }
      }
      const ev = {
        attemptId: out.attemptId,
        decision: d.decision,
        findings: d.findings,
        reviewed: reviewed?.attemptId,
        include,
      };
      await emit("review.decided", ev);
      applyRequestChanges(state, wf, id, step, ev.attemptId, include);
      return;
    }

    // accept: the host verifies traceability before recording acceptance.
    state.decided.add(out.attemptId);
    let problems: string[];
    try {
      problems = opts.policy.verify(inputs, reviewed!.content, d);
    } catch (err) {
      problems = [(err as Error).message];
    }
    if (problems.length) {
      await emit("acceptance.refused", { attemptId: out.attemptId, reviewed: reviewed?.attemptId, problems });
      const reason = `acceptance refused: ${problems.join("; ")}`;
      await emit("run.needs-operator", { reason });
      state.terminal = { status: "needs-operator", reason };
      return;
    }
    await emit("review.decided", {
      attemptId: out.attemptId,
      decision: "accept",
      findings: d.findings,
      reviewed: reviewed?.attemptId,
    });
    await exportAccepted(step, out.attemptId, reviewed!, d);
    state.terminal = { status: "accepted" };
  }

  async function exportAccepted(
    step: DecideStep,
    acceptanceId: string,
    reviewed: { attemptId: string; content: string },
    decision: Decision,
  ) {
    // Every body is built before anything is written.
    const files: Record<string, string> = {};
    for (const [file, ref] of Object.entries(step.on.accept.export)) {
      let body: string;
      if (!ref.endsWith(".output")) {
        if (!opts.policy.evidence) throw new Error(`no evidence renderer for ${ref}`);
        body = opts.policy.evidence(ref.slice(ref.lastIndexOf(".") + 1), inputs, reviewed.attemptId, decision);
      } else {
        body = state.outputs.get(ref.slice(0, -".output".length))!.content;
      }
      files[file] = body;
    }
    const exported = digestsOf(files);
    for (const [file, key] of Object.entries(wf.inputExports ?? {})) files[file] = inputs[key];
    const domain = opts.policy.receipt?.(inputs);
    const acceptance = state.attempts.get(acceptanceId)!;
    const receipt = {
      runId,
      workflow: wf.name,
      status: "accepted",
      startedAt,
      acceptedAt: new Date().toISOString(),
      executor: opts.executor.name,
      ...domain?.metadata,
      preflight,
      accepted: { artifact: reviewedExport(step), attemptId: reviewed.attemptId, sha256: sha256(reviewed.content) },
      acceptance: {
        attemptId: acceptanceId,
        familiar: acceptance.familiar,
        reviewed: reviewed.attemptId,
        ...domain?.acceptance,
      },
      exports: exported,
      bindings: opts.bindings,
      attempts: [...state.attempts.values()],
    };
    files["receipt.json"] = JSON.stringify(receipt, null, 2) + "\n";

    // run.accepted is the commit point, so the exports are staged out of
    // sight until it is journaled: a run folder never holds a receipt that
    // says "accepted" for a run the journal has not accepted. If the process
    // dies before the commit, resume re-validates the decision and stages
    // again. If it dies after, resume finishes the move.
    const staged = join(runDir, STAGED);
    await rm(staged, { recursive: true, force: true });
    await mkdir(staged);
    for (const [file, body] of Object.entries(files)) await writeFile(join(staged, file), body);
    const digests = digestsOf(files);
    await emit("run.accepted", {
      acceptance: acceptanceId,
      artifactAttempt: reviewed.attemptId,
      artifactSha256: receipt.accepted.sha256,
      files: digests,
    });
    await promote(runDir, digests);
  }
}

const STAGED = ".staged";

function digestsOf(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(files).map(([file, body]) => [file, sha256(body)]));
}

/**
 * Move the staged exports of an accepted run into its folder. `files` is what
 * run.accepted journaled, file name -> sha256. Safe to repeat: a file that has
 * already been moved must still match the commit at its final location.
 */
async function promote(runDir: string, files: Record<string, string>) {
  const staged = join(runDir, STAGED);
  const staging = await statIfPresent(staged);
  if (staging && !staging.isDirectory()) throw new Error("Expected a local staging directory");
  const pending: string[] = [];
  for (const [file, digest] of Object.entries(files)) {
    const source = join(staged, file);
    const stagedFile = staging && await statIfPresent(source);
    const path = stagedFile ? source : join(runDir, file);
    const stat = stagedFile ?? await lstat(path);
    if (!stat.isFile() || sha256(await readFile(path)) !== digest) {
      throw new Error(`${file}: export does not match the digest journaled in run.accepted`);
    }
    if (stagedFile) pending.push(file);
  }
  for (const file of pending) {
    await rename(join(staged, file), join(runDir, file));
  }
  if (staging) await rm(staged, { recursive: true, force: true });
}

async function statIfPresent(path: string) {
  try {
    return await lstat(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return undefined;
  }
}

/** The run.started event of an existing run: what the run was started with. */
export async function readRunStart(runDir: string): Promise<Event> {
  const events = parseJournal(await readFile(join(runDir, "events.jsonl"), "utf8"));
  const started = events.find((e) => e.type === "run.started");
  if (!started) throw new Error(`${runDir}: journal has no run.started event`);
  return started;
}

/** Parse the journal. A torn final line (killed mid-append) is dropped; corruption elsewhere is fatal. */
export function parseJournal(text: string): Event[] {
  const lines = text.split("\n").filter((l) => l.trim());
  const out: Event[] = [];
  lines.forEach((line, i) => {
    try {
      out.push(JSON.parse(line) as Event);
    } catch (err) {
      if (i === lines.length - 1 && !text.endsWith("\n")) return;
      throw new Error(`journal line ${i + 1} is corrupt: ${(err as Error).message}`);
    }
  });
  return out;
}

/**
 * Make the journal end on a line boundary before anything is appended to it.
 * parseJournal has already ignored a torn final line, but an append after it
 * would fuse two events into one corrupt line in the middle of the journal.
 * The fragment is cut away and returned so the resume can record it.
 */
async function repairTail(journal: string, text: string): Promise<string | undefined> {
  if (text === "" || text.endsWith("\n")) return undefined;
  const cut = text.lastIndexOf("\n") + 1;
  const last = text.slice(cut);
  try {
    JSON.parse(last);
  } catch {
    await truncate(journal, Buffer.byteLength(text.slice(0, cut)));
    return last;
  }
  await appendFile(journal, "\n"); // a whole event that only lost its newline
  return undefined;
}

/** Every step that reads `from`'s output, directly or through other steps. */
function dependentsOf(wf: Workflow, from: string): string[] {
  const found = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const [id, step] of Object.entries(wf.steps)) {
      if (id === from || found.has(id)) continue;
      const readsStale = step.reads.some((r) => {
        if (!r.endsWith(".output")) return false;
        const producer = r.slice(0, -".output".length);
        return producer === from || found.has(producer);
      });
      if (readsStale) {
        found.add(id);
        grew = true;
      }
    }
  }
  return [...found];
}

function applyRequestChanges(
  state: State,
  wf: Workflow,
  id: string,
  step: DecideStep,
  attemptId: string,
  include: Record<string, string>,
) {
  const rc = step.on.requestChanges;
  state.decided.add(attemptId);
  state.revisions.set(id, (state.revisions.get(id) ?? 0) + 1);
  // The returned step runs again, and so does everything built on its old
  // output. Leaving any of that in place would hand stale work to the review.
  for (const stale of [rc.returnTo, rc.then, ...dependentsOf(wf, rc.returnTo)]) state.outputs.delete(stale);
  state.extra.set(rc.returnTo, include);
}

/** Rebuild in-memory state from a run's journal. */
async function replay(events: Event[], state: State, runDir: string, wf: Workflow) {
  const stepOf = new Map<string, string>();
  for (const ev of events) {
    switch (ev.type) {
      case "attempt.dispatched": {
        const step = ev.step as string;
        const attemptId = ev.attemptId as string;
        stepOf.set(attemptId, step);
        state.attemptCounts.set(step, (state.attemptCounts.get(step) ?? 0) + 1);
        state.attempts.set(attemptId, {
          attemptId,
          step,
          familiar: ev.familiar as string,
          read: ev.read as Record<string, string>,
          status: "dispatched",
        });
        break;
      }
      case "attempt.completed": {
        const attemptId = ev.attemptId as string;
        const rec = state.attempts.get(attemptId)!;
        rec.status = "completed";
        rec.outputDigest = ev.outputDigest as string;
        if (typeof ev.sessionId === "string") rec.sessionId = ev.sessionId;
        if (typeof ev.backendSessionId === "string") rec.backendSessionId = ev.backendSessionId;
        if (ev.nativeRuntime) rec.nativeRuntime = ev.nativeRuntime as AttemptRecord["nativeRuntime"];
        const content = await readFile(join(runDir, "attempts", `${attemptId}.out`), "utf8");
        if (sha256(content) !== rec.outputDigest) {
          throw new Error(`${attemptId}: stored output does not match its journaled digest`);
        }
        state.outputs.set(stepOf.get(attemptId)!, { attemptId, content });
        break;
      }
      case "attempt.failed":
        state.attempts.get(ev.attemptId as string)!.status = "failed";
        break;
      case "attempt.abandoned":
        state.attempts.get(ev.attemptId as string)!.status = "abandoned";
        break;
      case "review.decided": {
        const attemptId = ev.attemptId as string;
        // An accept is only final once run.accepted is journaled; until then
        // resume re-validates and re-exports it.
        if (ev.decision === "accept") break;
        if (ev.decision === "requestChanges" && ev.include) {
          const id = stepOf.get(attemptId)!;
          const step = wf.steps[id];
          if (!isDecideStep(step)) throw new Error(`${attemptId}: decision journaled for a produce step`);
          applyRequestChanges(state, wf, id, step, attemptId, ev.include as Record<string, string>);
        } else {
          state.decided.add(attemptId);
        }
        break;
      }
      case "acceptance.refused":
        state.decided.add(ev.attemptId as string);
        break;
      case "run.accepted":
        state.decided.add(ev.acceptance as string);
        state.terminal = { status: "accepted" };
        break;
      case "run.needs-operator":
        state.terminal = { status: "needs-operator", reason: ev.reason as string, cause: ev.cause as string | undefined };
        break;
      case "run.deadline-extended":
        if (state.terminal?.cause === "deadline") state.terminal = undefined;
        break;
      case "run.cancelled":
        state.terminal = { status: "cancelled", reason: ev.reason as string };
        break;
      case "run.interrupted":
        state.terminal = { status: "interrupted", reason: ev.reason as string };
        break;
      case "run.resumed":
        state.terminal = undefined;
        break;
    }
  }
}

function result(
  runId: string,
  runDir: string,
  status: RunStatus,
  state: State,
  reason?: string,
): RunResult {
  return { runId, runDir, status, reason, attempts: [...state.attempts.values()] };
}
