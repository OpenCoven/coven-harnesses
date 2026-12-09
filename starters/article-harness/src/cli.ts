// article-harness CLI: preview, run, show.
//
//   node src/cli.ts preview                      # the offline demo, bundled roster
//   node src/cli.ts preview --executor coven     # your own Coven roster
//   node src/cli.ts run --executor scripted      # offline demo, recorded trace
//   node src/cli.ts run --executor coven         # dispatch to your familiars
//   node src/cli.ts run --resume <run-id>         # with the executor it started with
//   node src/cli.ts run --resume <run-id> --extend-deadline <minutes>
//   node src/cli.ts show <run-id>
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import workflow from "./workflow.ts";
import {
  defaultRosterPath,
  formatPreview,
  loadBindings,
  loadRoster,
  preview,
} from "./host/bindings.ts";
import type { RosterFamiliar } from "./host/bindings.ts";
import { CovenExecutor, ScriptedExecutor } from "./host/executors.ts";
import { assertRunId, parseJournal, readRunStart, runWorkflow } from "./host/runner.ts";
import type { Executor } from "./host/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    roster: { type: "string" },
    bindings: { type: "string", default: join(ROOT, "coven.bindings.json") },
    executor: { type: "string" },
    trace: { type: "string" },
    resume: { type: "string" },
    "extend-deadline": { type: "string" },
    "runs-dir": { type: "string", default: join(ROOT, "runs") },
  },
});

const DEMO_ROSTER = join(ROOT, "fixtures", "familiars.toml");

/**
 * The roster follows the executor. The scripted executor stands in for
 * familiars, so the offline preview and demo read the bundled roster and work
 * on a machine with no Coven. A live run reads the operator's own roster.
 */
function rosterPathFor(executor: string): string {
  if (values.roster) return resolve(values.roster);
  return executor === "scripted" ? DEMO_ROSTER : defaultRosterPath();
}

async function tryRoster(path: string): Promise<RosterFamiliar[] | null> {
  try {
    return await loadRoster(path);
  } catch {
    return null;
  }
}

function runDirFor(id: string): string {
  return join(values["runs-dir"]!, assertRunId(id));
}

/**
 * Which executor to use. A resume without --executor continues with the one
 * the run started with, so a live run is never finished from recorded fixtures
 * by accident. The host refuses a mismatch either way.
 */
async function executorNameFor(command: string): Promise<"scripted" | "coven"> {
  let name = values.executor;
  if (!name && command === "run" && values.resume) {
    name = String((await readRunStart(runDirFor(values.resume))).executor).split(":")[0];
  }
  name ??= "scripted";
  if (name !== "scripted" && name !== "coven") throw new Error(`unknown executor "${name}" (scripted | coven)`);
  return name;
}

/**
 * The scripted demo picks the recorded trace that matches the brief's
 * audience. A resumed run replays the trace it started with.
 */
async function scriptedFor(): Promise<Executor> {
  if (values.trace) return ScriptedExecutor.fromFile(resolve(values.trace), ROOT);
  if (values.resume) {
    const started = String((await readRunStart(runDirFor(values.resume))).executor);
    if (started.startsWith("scripted:")) {
      return ScriptedExecutor.fromFile(resolve(ROOT, started.slice("scripted:".length)), ROOT);
    }
  }
  const brief = (await readFile(join(ROOT, workflow.inputs.brief), "utf8")).replace(/<!--[\s\S]*?-->/g, "");
  const audience = /^Audience:\s*(.*)$/m.exec(brief)?.[1] ?? "";
  const which = /mobile/i.test(audience) ? "mobile" : "desktop";
  return ScriptedExecutor.fromFile(join(ROOT, "fixtures", `${which}.trace.json`), ROOT);
}

async function main(): Promise<number> {
  const [command = "preview", arg] = positionals;

  if (command === "show") {
    if (!arg) throw new Error("usage: show <run-id>");
    const dir = runDirFor(arg);
    // parseJournal tolerates a final line torn by a kill; show never repairs.
    const events = parseJournal(await readFile(join(dir, "events.jsonl"), "utf8")) as Array<Record<string, any>>;
    for (const ev of events) {
      const detail = ev.attemptId ? `${ev.attemptId}${ev.familiar ? ` -> ${ev.familiar}` : ""}` : ev.reason ?? "";
      const extra = ev.decision ? ` ${ev.decision}${ev.reviewed ? ` (reviewed ${ev.reviewed})` : ""}` : "";
      console.log(`${ev.t}  ${ev.type.padEnd(20)} ${detail}${extra}`);
      for (const f of ev.findings ?? []) console.log(`    finding: ${f}`);
      for (const p of ev.problems ?? []) console.log(`    problem: ${p}`);
    }
    return 0;
  }

  // Arguments are checked before any run is looked up.
  let extendDeadlineMs: number | undefined;
  if (values["extend-deadline"] !== undefined) {
    if (!values.resume) throw new Error("--extend-deadline only applies to --resume <run-id>");
    const minutes = Number(values["extend-deadline"]);
    if (!Number.isFinite(minutes) || minutes <= 0) throw new Error("--extend-deadline takes a number of minutes, e.g. --extend-deadline 20");
    extendDeadlineMs = minutes * 60_000;
  }

  const executorName = await executorNameFor(command);
  const rosterPath = rosterPathFor(executorName);
  const roster = await tryRoster(rosterPath);
  const binding = await loadBindings(resolve(values.bindings!));
  const p = preview(workflow, roster, binding);

  if (command === "preview") {
    console.log(formatPreview(workflow, p));
    const note = rosterPath === DEMO_ROSTER ? " (bundled demo roster)" : "";
    console.log(`\nRoster: ${roster ? rosterPath + note : `not found at ${rosterPath}`}`);
    if (rosterPath === DEMO_ROSTER) {
      console.log("Check your own Coven before a live run: npm run preview:live");
    }
    return p.ok ? 0 : 1;
  }

  if (command !== "run") throw new Error(`unknown command "${command}"`);
  if (!p.ok) {
    console.error(formatPreview(workflow, p));
    return 1;
  }

  let executor: Executor;
  if (executorName === "scripted") executor = await scriptedFor();
  else executor = new CovenExecutor({ harness: binding.harness ?? "claude", cwd: ROOT });

  const controller = new AbortController();
  process.once("SIGINT", () => {
    console.error("\nCancelling: no new work will start and nothing will be exported.");
    controller.abort();
  });

  const bindings = Object.fromEntries(Object.entries(p.bindings).map(([cap, b]) => [cap, b.familiar]));
  const res = await runWorkflow({
    root: ROOT,
    workflow,
    bindings,
    executor,
    runsDir: values["runs-dir"],
    resume: values.resume,
    extendDeadlineMs,
    signal: controller.signal,
  });

  console.log(`${res.runId}  ${res.status}${res.reason ? `: ${res.reason}` : ""}`);
  for (const a of res.attempts) console.log(`  ${a.attemptId.padEnd(16)} ${a.familiar.padEnd(8)} ${a.status}`);
  console.log(`\nRun folder: ${res.runDir}`);
  if (res.status === "accepted") console.log("Open draft.md, claims.json and receipt.json there.");
  if (res.status === "interrupted") console.log(`Resume with: node src/cli.ts run --resume ${res.runId}`);
  if (res.reason?.startsWith("run deadline exceeded")) {
    console.log(`Give it more time with: node src/cli.ts run --resume ${res.runId} --extend-deadline <minutes>`);
  }
  console.log(`Trace: node src/cli.ts show ${res.runId}`);
  return res.status === "accepted" ? 0 : 2;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(String(err?.message ?? err));
    process.exit(1);
  },
);
