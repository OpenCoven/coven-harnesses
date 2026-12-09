// Executors turn an Assignment into text. The host never trusts an executor
// for identity, authority or acceptance: those are checked by the host.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { Assignment, Executor } from "./types.ts";

// ---------------------------------------------------------------------------
// Scripted executor: replays a recorded trace. Used by tests and by the
// offline demo so a builder can see the full flow without model calls.
// It stands in for familiars; it is not one.

export interface TraceEntry {
  output?: string | object;
  /** Path relative to the trace file's base directory. */
  outputFile?: string;
  /** Simulated latency, to make parallel starts visible. */
  delayMs?: number;
  /** Throw instead of returning, to exercise recovery. */
  fail?: string;
}

export interface Trace {
  description?: string;
  /** step -> entries indexed by attempt (1-based attempt = index 0). */
  steps: Record<string, TraceEntry[]>;
}

export class ScriptedExecutor implements Executor {
  readonly name: string;
  readonly calls: Assignment[] = [];
  inFlight = 0;
  maxInFlight = 0;
  private trace: Trace;
  private baseDir: string;

  constructor(trace: Trace, baseDir: string, name = "scripted") {
    this.trace = trace;
    this.baseDir = baseDir;
    this.name = name;
  }

  static async fromFile(path: string, baseDir: string): Promise<ScriptedExecutor> {
    const trace = JSON.parse(await readFile(path, "utf8")) as Trace;
    // Named by the trace it replays, relative to the starter, so a resume can find it again.
    return new ScriptedExecutor(trace, baseDir, `scripted:${relative(baseDir, path)}`);
  }

  async execute(a: Assignment, signal: AbortSignal): Promise<string> {
    this.calls.push(a);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      const entries = this.trace.steps[a.step] ?? [];
      const entry = entries[Math.min(a.attempt, entries.length) - 1];
      if (!entry) throw new Error(`trace has no entry for ${a.attemptId}`);
      if (entry.delayMs) await sleep(entry.delayMs, signal);
      if (signal.aborted) throw new Error("aborted");
      if (entry.fail) throw new Error(entry.fail);
      if (entry.outputFile) return await readFile(join(this.baseDir, entry.outputFile), "utf8");
      if (typeof entry.output === "string") return entry.output;
      return JSON.stringify(entry.output, null, 2);
    } finally {
      this.inFlight--;
    }
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });
}

// ---------------------------------------------------------------------------
// Coven executor: dispatches each assignment as a supervised Coven session
// with the bound familiar's identity injected by the daemon.

export function buildPrompt(a: Assignment): string {
  const parts = [
    `Coven run ${a.runId} · work ${a.workId} · attempt ${a.attemptId}`,
    `You are assigned the "${a.capability}" capability for this step.`,
    "",
    "## Instruction",
    a.instruction,
    "",
    "## Allowed effects",
    ...a.allowedEffects.map((e) => `- ${e}`),
    "Do not edit files, run commands with side effects, or contact anyone. Reply with your output only.",
    "",
  ];
  for (const [name, content] of Object.entries(a.inputs)) {
    parts.push(`## Input: ${name}`, "", content.trim(), "");
  }
  if (a.kind === "decide") {
    parts.push(
      "## Output contract",
      "Reply with a single ```json block:",
      '{ "decision": "accept" | "requestChanges", "findings": string[], "claims": [{ "text": string, "sourceId": string, "quote": string }] }',
      "- findings: one actionable item per problem; empty when accepting.",
      "- claims: required when accepting. text must appear verbatim in the draft; quote must appear verbatim in the cited source.",
      "- Only accept if every quote actually supports its claim.",
    );
  }
  return parts.join("\n");
}

/**
 * `coven run` takes the whole prompt as one argument, and Linux caps a single
 * argument at 128 KiB. Past this size the executor refuses the attempt with a
 * message that says why, rather than letting the spawn fail with E2BIG.
 */
export const MAX_PROMPT_BYTES = 120_000;

export interface CovenExecutorOptions {
  harness: string;
  cwd: string;
  /** Override the CLI binary, e.g. for tests. */
  bin?: string;
}

export class CovenExecutor implements Executor {
  readonly name: string;
  private opts: CovenExecutorOptions;

  constructor(opts: CovenExecutorOptions) {
    this.opts = opts;
    this.name = `coven:${opts.harness}`;
  }

  execute(a: Assignment, signal: AbortSignal): Promise<string> {
    const prompt = buildPrompt(a);
    const bytes = Buffer.byteLength(prompt);
    if (bytes > MAX_PROMPT_BYTES) {
      return Promise.reject(
        new Error(
          `${a.attemptId}: the prompt is ${bytes} bytes, over the ${MAX_PROMPT_BYTES}-byte limit for one coven run argument. ` +
            "Trim the brief or the sources.",
        ),
      );
    }
    const args = [
      "run",
      this.opts.harness,
      "--familiar",
      a.familiar,
      "--permission",
      "read-only",
      "--stream-json",
      "--archive",
      "--title",
      `${a.runId} ${a.attemptId}`,
      "--labels",
      // Labels are comma-separated, so the workflow name is reduced to label-safe characters.
      `harness:${a.workflow.replace(/[^\w.-]+/g, "-")},run:${a.runId},attempt:${a.attemptId}`,
      prompt,
    ];
    return new Promise((resolve, reject) => {
      const child = spawn(this.opts.bin ?? "coven", args, {
        cwd: this.opts.cwd,
        stdio: ["ignore", "pipe", "pipe"],
        signal,
      });
      let stdout = "";
      let stderr = "";
      // Decode as a stream: a character split across two chunks must not be
      // decoded half at a time.
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => (stdout += chunk));
      child.stderr.on("data", (chunk: string) => (stderr += chunk));
      child.on("error", reject);
      child.on("close", (code) => {
        const text = extractResult(stdout);
        if (code === 0 && text !== null) resolve(text);
        else reject(new Error(`coven run exited ${code}: ${(stderr || stdout).trim().slice(-400)}`));
      });
    });
  }
}

/** Pull the final result text out of `coven run --stream-json` output. */
export function extractResult(jsonl: string): string | null {
  let last: string | null = null;
  for (const line of jsonl.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    try {
      const ev = JSON.parse(line) as { type?: string; result?: unknown; is_error?: boolean };
      if (ev.type === "result" && typeof ev.result === "string" && !ev.is_error) last = ev.result;
    } catch {
      // ignore non-JSON lines
    }
  }
  return last;
}
