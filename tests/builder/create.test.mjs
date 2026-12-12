import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const launcher = fileURLToPath(new URL("../../harness.mjs", import.meta.url));

async function workspace(t) {
  const cwd = await mkdtemp(join(tmpdir(), "builder-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  // Use the absolute Node executable with no credentials, provider bins or roster.
  const env = { PATH: "", COVEN_HOME: join(cwd, "absent"), TMPDIR: cwd, TEMP: cwd, TMP: cwd };
  const project = join(cwd, "my harness");
  function invoke(cli, args, status = 0) {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stderr || result.stdout);
    return status === 1 ? result.stderr : result.stdout;
  }
  return {
    project,
    create: (starter, args = [], status) => invoke(launcher, ["create", starter, project, ...args], status),
    run: (args, status) => invoke(join(project, "harness.mjs"), args, status),
  };
}

test("a named copy resolves the same workflow in the CLI and receipt", async t => {
  const { project, create, run } = await workspace(t);
  const name = "night-count";
  assert.equal(JSON.parse(create("test-report", ["--name", name])).starter, name);
  assert.deepEqual(await readdir(join(project, "starters")), [name]);
  const preview = JSON.parse(run(["preview", name, "--json"]));
  assert.ok(preview.bindings["test-reporting"]);
  const verified = JSON.parse(run(["verify", name]));
  const receipt = JSON.parse(await readFile(join(verified.runDir, "receipt.json"), "utf8"));
  assert.equal(receipt.workflow, name);
  assert.equal(receipt.accepted.artifact, "report.json");
});

test("invalid names and occupied destinations cannot overwrite a project", async t => {
  const { project, create } = await workspace(t);
  for (const name of ["", "../outside", "two/parts", "-option", "two words"]) {
    assert.match(create("inventory-variance", ["--name", name], 1), /workflow name/);
  }
  create("inventory-variance");
  const saved = join(project, "AGENTS.md");
  await writeFile(saved, "local edits");
  assert.match(create("test-report", [], 1), /EEXIST/);
  assert.equal(await readFile(saved, "utf8"), "local edits");
});

test("a standalone inventory run resumes its review and accepts exactly once", async t => {
  const { project, create, run } = await workspace(t);
  const name = "inventory-variance";
  create(name);
  const traceFile = join(project, "starters", name, "fixtures", "recorded.trace.json");
  const trace = JSON.parse(await readFile(traceFile, "utf8"));
  trace.steps.review.unshift({ fail: "interrupted review" });
  await writeFile(traceFile, JSON.stringify(trace));
  const first = JSON.parse(run(["run", name, "--json"], 2));
  assert.equal(first.status, "interrupted");
  const resume = ["run", name, "--resume", first.runId, "--json"];
  const result = JSON.parse(run(resume));
  assert.equal(result.runId, first.runId);
  assert.equal(result.status, "accepted");
  assert.deepEqual(result.attempts.map(a => a.attemptId), ["reconcile.a1", "review.a1", "review.a2"]);
  run(resume);
  const journal = run(["show", name, first.runId]);
  assert.equal(journal.match(/run\.accepted/g)?.length, 1);

  const receipt = JSON.parse(await readFile(join(result.runDir, "receipt.json"), "utf8"));
  assert.equal(receipt.acceptance.attemptId, "review.a2");
  assert.equal(receipt.accepted.attemptId, "reconcile.a1");
  const bytes = await readFile(join(result.runDir, "variance.json"));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), receipt.accepted.sha256);
  assert.deepEqual(JSON.parse(bytes.toString()), [
    { sku: "B", variance: -3 }, { sku: "C", variance: 2 }, { sku: "D", variance: 4 },
  ]);
});
