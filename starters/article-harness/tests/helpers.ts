import { cp, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ScriptedExecutor } from "../../../shared/host/executors.ts";
import type { Trace } from "../../../shared/host/executors.ts";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const BINDINGS = {
  "source-review": "sage",
  "editorial-writing": "charm",
  coordination: "nova",
};

/** Copy the starter's inputs into a scratch root so tests never touch real files. */
export async function scratchRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "article-harness-"));
  for (const p of ["brief.md", "rubric.md", "sources", "fixtures"]) {
    await cp(join(ROOT, p), join(dir, p), { recursive: true });
  }
  return dir;
}

export async function loadTrace(name: string): Promise<Trace> {
  return JSON.parse(await readFile(join(ROOT, "fixtures", `${name}.trace.json`), "utf8")) as Trace;
}

export async function scripted(name: string, root: string): Promise<ScriptedExecutor> {
  return new ScriptedExecutor(await loadTrace(name), root);
}

export async function readJson<T = any>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

export async function events(runDir: string): Promise<any[]> {
  return (await readFile(join(runDir, "events.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
}
