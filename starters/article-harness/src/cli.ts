// article-harness CLI: preview, run, show.
//
//   node src/cli.ts preview                      # the offline demo, bundled roster
//   node src/cli.ts preview --executor coven     # your own Coven roster
//   node src/cli.ts run --executor scripted      # offline demo, recorded trace
//   node src/cli.ts run --executor coven         # dispatch to your familiars
//   node src/cli.ts run --resume <run-id>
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
import { parseJournal, runWorkflow } from "./host/runner.ts";
import type { Executor } from "./host/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    roster: { type: "string" },
    bindings: { type: "string", default: join(ROOT, "coven.bindings.json") },
    executor: { type: "string", default: "scripted" },
    trace: { type: "string" },
    resume: { type: "string" },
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
  if (!/^[\w.-]+$/.test(id) || id.includes("..")) throw new Error(`invalid run id "${id}"`);
  return join(values["runs-dir"]!, id);
}

/**
 * The scripted demo picks the recorded trace that matches the brief's
 * audience. A resumed run uses the brief it started with, not the live file.
 */
async function scriptedFor(): Promise<Executor> {
  if (values.trace) return ScriptedExecutor.fromFile(resolve(values.trace), ROOT);
  const briefPath = values.resume
    ? join(runDirFor(values.resume), "inputs", workflow.inputs.brief)
    : join(ROOT, workflow.inputs.brief);
  const brief = (await readFile(briefPath, "utf8")).replace(/<!--[\s\S]*?-->/g, "");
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

  const executorName = values.executor!;
  if (executorName !== "scripted" && executorName !== "coven") {
    throw new Error(`unknown executor "${executorName}" (scripted | coven)`);
  }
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
    signal: controller.signal,
  });

  console.log(`${res.runId}  ${res.status}${res.reason ? `: ${res.reason}` : ""}`);
  for (const a of res.attempts) console.log(`  ${a.attemptId.padEnd(16)} ${a.familiar.padEnd(8)} ${a.status}`);
  console.log(`\nRun folder: ${res.runDir}`);
  if (res.status === "accepted") console.log("Open draft.md, claims.json and receipt.json there.");
  if (res.status === "interrupted") console.log(`Resume with: node src/cli.ts run --executor ${values.executor} --resume ${res.runId}`);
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
