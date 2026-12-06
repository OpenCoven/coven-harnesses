// Capability binding. The operator's Coven owns identity: this module only
// reads the roster and the operator's binding file. It never creates or edits
// a familiar.
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDecideStep } from "./types.ts";
import type { Workflow } from "./types.ts";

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

/**
 * Read `[[familiar]]` entries from familiars.toml. Only flat
 * `key = "string"` pairs are needed, so this avoids a TOML dependency.
 */
export function parseRoster(toml: string): RosterFamiliar[] {
  const out: RosterFamiliar[] = [];
  let current: Record<string, string> | null = null;
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "[[familiar]]") {
      current = {};
      out.push(current as unknown as RosterFamiliar);
      continue;
    }
    if (line.startsWith("[")) {
      current = null;
      continue;
    }
    const m = /^([A-Za-z_][\w-]*)\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(line);
    if (current && m) current[m[1]] = m[2];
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
  const inputNames = new Set([
    "brief",
    "rubric",
    "sources",
    ...Object.keys(wf.inputs.sources).map((id) => `source:${id}`),
  ]);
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

  for (const [id, step] of Object.entries(wf.steps)) {
    if (isDecideStep(step)) {
      const rc = step.on.requestChanges;
      if (!wf.steps[rc.returnTo]) problems.push(`${id}: returnTo "${rc.returnTo}" is not a step.`);
      if (!wf.steps[rc.then]) problems.push(`${id}: then "${rc.then}" is not a step.`);
    }
  }

  let waves: string[][] = [];
  try {
    waves = planWaves(wf);
  } catch (err) {
    problems.push((err as Error).message);
  }

  const sources = Object.values(wf.inputs.sources);
  return {
    ok: problems.length === 0,
    bindings,
    problems,
    waves,
    limits: wf.limits,
    effects: [
      `read ${[wf.inputs.brief, wf.inputs.rubric, ...sources].join(", ")}`,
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
