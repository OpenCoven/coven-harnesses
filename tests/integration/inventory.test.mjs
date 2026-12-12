import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("a standalone inventory receipt verifies until its export changes", t => {
  const scratch = mkdtempSync(join(tmpdir(), "inventory-integration-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const project = join(scratch, "project");
  const starter = "inventory-variance";
  function run(cwd, args, status = 0) {
    const child = spawnSync(process.execPath, args, {
      cwd, encoding: "utf8", timeout: 60000,
      env: { HOME: scratch, COVEN_HOME: join(scratch, "absent"), TMPDIR: scratch, TEMP: scratch, TMP: scratch },
    });
    assert.ifError(child.error);
    assert.equal(child.status, status, child.stdout + child.stderr);
    return JSON.parse(child.stdout);
  }

  run(new URL("../../", import.meta.url), ["harness.mjs", "create", starter, project]);
  run(project, ["harness.mjs", "preview", starter, "--json"]);
  const { runDir, sha256 } = run(project, ["harness.mjs", "verify", starter]);
  const file = join(runDir, "variance.json");
  const bytes = readFileSync(file);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256);
  assert.deepEqual(JSON.parse(bytes).sort((a, b) => a.sku.localeCompare(b.sku)), [
    { sku: "B", variance: -3 },
    { sku: "C", variance: 2 },
    { sku: "D", variance: 4 },
  ]);

  const qualify = ["shared/qualify.mjs", starter, "--json"];
  assert.equal(run(project, qualify).ok, true);
  const inspect = [...qualify, "--run-dir", runDir];
  assert.equal(run(project, inspect).accepted.sha256, sha256);
  writeFileSync(file, "[]");
  assert.equal(run(project, inspect, 1).ok, false);
  assert.equal(readFileSync(file, "utf8"), "[]");
});
