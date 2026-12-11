// Capability binding. The operator's Coven owns identity: this module only
// reads the roster and the operator's binding file. It never creates or edits
// a familiar.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDecideStep } from "./types.ts";
import type { DecideStep, Workflow } from "./types.ts";

export interface RosterFamiliar {
  id: string;
  displayName?: string;
  role?: string;
}

export interface BindingFile {
  /** Harness passed to `coven run` by the coven executor. */
  harness?: string;
  /** Capability -> familiar id. */
  capabilities: Record<string, string>;
}

export function defaultRosterPath(): string {
  const home = process.env.COVEN_HOME ?? join(homedir(), ".coven");
  return join(home, "familiars.toml");
}

/** Drop a trailing `# comment`, unless the `#` is inside a string. */
function stripComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#") return line.slice(0, i);
  }
  return line;
}

const ESCAPES: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };

/** Decode the escapes of a TOML basic ("double-quoted") string. */
function unescapeBasic(text: string): string {
  return text.replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (whole, e: string) =>
    e.length > 1 ? String.fromCodePoint(parseInt(e.slice(1), 16)) : (ESCAPES[e] ?? whole),
  );
}

/**
 * Read `[[familiar]]` entries from familiars.toml. Only flat `key = "string"`
 * pairs are needed, so this avoids a TOML dependency. It reads basic and
 * literal ('single-quoted') strings and ignores comments; other value types
 * are skipped.
 */
export function parseRoster(toml: string): RosterFamiliar[] {
  const out: RosterFamiliar[] = [];
  let current: Record<string, string> | null = null;
  for (const raw of toml.split(/\r?\n/)) {
    const line = stripComment(raw).trim();
    if (/^\[\[\s*familiar\s*\]\]$/.test(line)) {
      current = {};
      out.push(current as unknown as RosterFamiliar);
      continue;
    }
    if (line.startsWith("[")) {
      current = null;
      continue;
    }
    const m = /^([A-Za-z_][\w-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')$/.exec(line);
    if (current && m) current[m[1]] = m[2] !== undefined ? unescapeBasic(m[2]) : m[3];
  }
  return out
    .map((f) => f as unknown as Record<string, string>)
    .filter((f) => typeof f.id === "string" && f.id.length > 0)
    .map((f) => ({ id: f.id, displayName: f.display_name, role: f.role }));
}

export async function loadRoster(path: string): Promise<RosterFamiliar[]> {
  return parseRoster(await readFile(path, "utf8"));
}

export async function loadBindings(path: string): Promise<BindingFile> {
  const parsed = JSON.parse(await readFile(path, "utf8")) as BindingFile;
  if (!parsed || typeof parsed.capabilities !== "object") {
    throw new Error(`${path}: expected a "capabilities" object`);
  }
  return parsed;
}

export interface Preview {
  ok: boolean;
  bindings: Record<string, { familiar: string; displayName?: string; role?: string }>;
  problems: string[];
  /** Steps grouped by when they can start. */
  waves: string[][];
  limits: Workflow["limits"];
  effects: string[];
}

/** Compute the start order. Decide steps run after everything they read. */
export function planWaves(wf: Workflow): string[][] {
  // Same read names the runner accepts: inputs, "sources", "source:<id>", "<step>.output".
  const inputNames = new Set([...Object.keys(wf.inputs), ...Object.keys(wf.groups ?? {})]);
  for (const [id, step] of Object.entries(wf.steps)) {
    for (const r of step.reads) {
      const ok = inputNames.has(r) || (r.endsWith(".output") && r.slice(0, -".output".length) in wf.steps);
      if (!ok) throw new Error(`${id} reads "${r}", which is not an input or a step output`);
    }
  }
  const done = new Set<string>();
  const remaining = new Set(Object.keys(wf.steps));
  const waves: string[][] = [];
  while (remaining.size > 0) {
    const wave = [...remaining].filter((id) =>
      wf.steps[id].reads.every((r) => inputNames.has(r) || done.has(r.slice(0, -".output".length))),
    );
    if (wave.length === 0) {
      throw new Error(`workflow has unsatisfiable reads: ${[...remaining].join(", ")}`);
    }
    for (const id of wave) {
      remaining.delete(id);
      done.add(id);
    }
    waves.push(wave);
  }
  return waves;
}

/** Files the host writes into a run folder itself. An export may not take one of these names. */
const HOST_FILES = new Set(["receipt.json", "events.jsonl", "run.lock", "inputs", "attempts"]);

/** The export that carries the work a decide step accepts: its file name. */
export function reviewedExport(step: DecideStep): string | undefined {
  const ref = `${step.on.requestChanges.returnTo}.output`;
  return Object.entries(step.on.accept.export).find(([, r]) => r === ref)?.[0];
}

/**
 * Check how each decide step is wired, and return what is wrong with it.
 * Builders edit src/workflow.ts and leave the host alone, so a mistake has to
 * be named before any work starts rather than thrown from the middle of an
 * acceptance.
 */
export function validateWorkflow(wf: Workflow): string[] {
  const problems: string[] = [];
  for (const [key, path] of Object.entries(wf.inputs)) {
    if (!key || key.endsWith(".output") || !path.split("/").every(part => /^[\w.-]+$/.test(part) && part !== "." && part !== "..")) {
      problems.push(`Invalid input name or relative path: ${key} (${path}).`);
    }
  }
  for (const [group, keys] of Object.entries(wf.groups ?? {})) {
    if (Object.hasOwn(wf.inputs, group) || group.endsWith(".output") || !keys.every(key => Object.hasOwn(wf.inputs, key))) {
      problems.push(`Invalid input group "${group}".`);
    }
  }
  for (const [file, key] of Object.entries(wf.inputExports ?? {})) {
    if (!/^[A-Za-z0-9][\w.-]*$/.test(file) || HOST_FILES.has(file) || !Object.hasOwn(wf.inputs, key)) {
      problems.push(`Invalid input export "${file}" from "${key}".`);
    }
  }
  const isStepOutput = (ref: string) =>
    ref.endsWith(".output") && Object.hasOwn(wf.steps, ref.slice(0, -".output".length));

  for (const [id, step] of Object.entries(wf.steps)) {
    if (!isDecideStep(step)) continue;
    const rc = step.on.requestChanges;
    const reviewed = `${rc.returnTo}.output`;

    if (!Object.hasOwn(wf.steps, rc.returnTo)) {
      problems.push(`${id}: returnTo "${rc.returnTo}" is not a step.`);
    } else if (!step.reads.includes(reviewed)) {
      problems.push(`${id}: returnTo is "${rc.returnTo}", but ${id} does not read "${reviewed}", so it would decide on work it never saw.`);
    }
    if (!Object.hasOwn(wf.steps, rc.then)) problems.push(`${id}: then "${rc.then}" is not a step.`);

    for (const ref of rc.include) {
      if (!isStepOutput(ref) && ref !== `${id}.findings`) {
        problems.push(`${id}: include "${ref}" is not a step output or "${id}.findings".`);
      }
    }

    const exports = Object.entries(step.on.accept.export);
    for (const [file, ref] of exports) {
      if (!/^[A-Za-z0-9][\w.-]*$/.test(file) || (HOST_FILES.has(file) || Object.hasOwn(wf.inputExports ?? {}, file))) {
        problems.push(`${id}: export name "${file}" must be a plain file name that the host does not write itself.`);
      }
      if (wf.decisionExports?.some(key => ref === `${id}.${key}`)) continue;
      if (!isStepOutput(ref)) {
        problems.push(`${id}: export "${file}" refers to "${ref}", which is not a step output or decision evidence.`);
      } else if (!step.reads.includes(ref)) {
        // Only what the decide step read is certain to exist, and to be what it accepted.
        problems.push(`${id}: exports "${ref}" without reading it. Add it to the step's reads.`);
      }
    }
    const carriers = exports.filter(([, ref]) => ref === reviewed).length;
    if (carriers !== 1) {
      problems.push(`${id}: exactly one export must carry "${reviewed}", the work this step accepts (found ${carriers}).`);
    }
  }
  return problems;
}

export function preview(
  wf: Workflow,
  roster: RosterFamiliar[] | null,
  binding: BindingFile,
): Preview {
  const problems: string[] = [];
  const bindings: Preview["bindings"] = {};
  const byId = new Map((roster ?? []).map((f) => [f.id, f]));
  const eligible = (roster ?? []).map((f) => f.id).join(", ") || "(none)";

  if (roster === null) {
    problems.push(
      "No familiar roster found. Point --roster at your familiars.toml or set COVEN_HOME.",
    );
  }

  const needed = new Set(Object.values(wf.steps).map((s) => s.capability));
  for (const cap of needed) {
    const id = binding.capabilities[cap];
    if (!id) {
      problems.push(
        `Capability "${cap}" is unbound. Add it to coven.bindings.json with one of: ${eligible}.`,
      );
      continue;
    }
    const fam = byId.get(id);
    if (roster !== null && !fam) {
      problems.push(
        `Capability "${cap}" is bound to "${id}", which is not in this Coven. Eligible: ${eligible}.`,
      );
      continue;
    }
    bindings[cap] = { familiar: id, displayName: fam?.displayName, role: fam?.role };
  }

  problems.push(...validateWorkflow(wf));

  let waves: string[][] = [];
  try {
    waves = planWaves(wf);
  } catch (err) {
    problems.push((err as Error).message);
  }

  return {
    ok: problems.length === 0,
    bindings,
    problems,
    waves,
    limits: wf.limits,
    effects: [
      `read ${Object.values(wf.inputs).join(", ")}`,
      "write runs/<run-id>/ (local only)",
    ],
  };
}

export function formatPreview(wf: Workflow, p: Preview): string {
  const lines: string[] = [`Preview: ${wf.name}`, ""];
  lines.push("Bindings");
  for (const [cap, b] of Object.entries(p.bindings)) {
    const who = b.displayName ? `${b.displayName} (${b.familiar})` : b.familiar;
    lines.push(`  ${cap.padEnd(20)} -> ${who}${b.role ? ` · ${b.role}` : ""}`);
  }
  lines.push("", "Order");
  p.waves.forEach((wave, i) => {
    const label = wave
      .map((id) => `${id} [${p.bindings[wf.steps[id].capability]?.familiar ?? "unbound"}]`)
      .join(" + ");
    lines.push(`  ${i + 1}. ${label}${wave.length > 1 ? "  (start together)" : ""}`);
  });
  lines.push(
    "",
    "Limits",
    `  concurrency ${p.limits.concurrency} · deadline ${Math.round(p.limits.deadlineMs / 1000)}s`,
    "",
    "Permitted effects",
    ...p.effects.map((e) => `  ${e}`),
  );
  if (p.problems.length) {
    lines.push("", "Cannot start:", ...p.problems.map((x) => `  - ${x}`));
  }
  return lines.join("\n");
}
