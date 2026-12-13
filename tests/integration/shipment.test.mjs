import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("a standalone builder can replace the domain without editing shared code", t => {
  const home = mkdtempSync(join(tmpdir(), "portable Ω "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const project = join(home, "first");
  const derived = join(home, "second");
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const node = (cwd, ...args) => execFileSync(process.execPath, args, {
    cwd, encoding: "utf8", env: { HOME: home, TMPDIR: home, PATH: home },
  });
  node(root, "harness.mjs", "create", "inventory-variance", project, "--name", "shipment");
  cpSync(new URL("./fixtures/shipment/", import.meta.url), join(project, "starters/shipment"), { recursive: true });
  node(project, "harness.mjs", "create", "shipment", derived, "--name", "delivery");
  node(derived, "--test", "starters/delivery/tests/*.test.ts");
  const result = JSON.parse(node(derived, "shared/conformance.mjs", "delivery", "--json"));
  assert.equal(result.ok, true);
  const inspection = result.checks.find(c => c.name === "inspection").evidence;
  assert.equal(inspection.review.reviewed, "balance.a2");
  assert.equal(inspection.accepted.artifact, "balance.json");
  assert.deepEqual(result.checks.find(c => c.name === "domain-refusal").evidence.problems, ["Incorrect shipment totals"]);
});
