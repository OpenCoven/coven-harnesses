import { spawnSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { inspectRun } from "./qualification/inspect.mjs";

async function offline(starter) {
  const dir = await mkdtemp(join(resolve(tmpdir()), "qualification-"));
  const env = { HOME: dir, COVEN_HOME: join(dir, "absent"), TMPDIR: dir, TEMP: dir, TMP: dir };
  function launch(command, ...args) {
    const child = spawnSync(process.execPath, ["harness.mjs", command, starter, ...args], {
      cwd: new URL("../", import.meta.url), env, encoding: "utf8", timeout: 120000,
    });
    if (child.error) throw child.error;
    if (child.status !== 0) throw new Error(command + " failed: " + (child.stdout || child.stderr).trim());
    return JSON.parse(child.stdout);
  }
  launch("preview", "--executor", "scripted", "--json");
  return launch("verify");
}

const report = { ok: false, outcome: "refused", node: process.version };
try {
  const { values, positionals: [starter, ...extra] } = parseArgs({
    allowPositionals: true,
    options: { json: { type: "boolean" }, "run-dir": { type: "string", multiple: true } },
  });
  const dirs = values["run-dir"];
  if (!values.json || extra.length || !starter || !/^[a-z0-9][a-z0-9-]*$/.test(starter) ||
      (dirs && (dirs.length !== 1 || !dirs[0].trim()))) {
    throw new Error("Usage: node shared/qualify.mjs <starter> [--run-dir <dir>] --json");
  }
  report.starter = starter;
  const source = new URL("../starters/" + starter + "/src/", import.meta.url);
  const { default: workflow } = await import(new URL("workflow.ts", source));
  const { policy } = await import(new URL("policy.ts", source));
  const run = dirs ? undefined : await offline(starter);
  report.runDir = resolve(dirs?.[0] ?? run.runDir);
  await inspectRun(report, workflow, policy);
  if (run && (report.runId !== run.runId || report.accepted.sha256 !== run.sha256 || report.live)) {
    throw new Error("Offline verification disagrees with the recorded run");
  }
  report.ok = true;
  report.outcome = report.live ? "live-verified" : "offline-pass";
} catch (error) {
  report.reason = error.message;
  if (error.incomplete || error.code === "ENOENT") report.outcome = "incomplete";
  process.exitCode = report.outcome === "incomplete" ? 2 : 1;
}
console.log(JSON.stringify(report));
