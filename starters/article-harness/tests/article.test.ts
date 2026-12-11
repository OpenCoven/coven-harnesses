// Domain tests for the example: desktop recovery is available; mobile is planned.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import workflow from "../src/workflow.ts";
import { runWorkflow } from "../src/run.ts";
import { checkClaims } from "../src/policy.ts";
import { sha256 } from "../../../shared/host/validate.ts";
import { BINDINGS, events, readJson, scratchRoot, scripted } from "./helpers.ts";

test("desktop: the 'any device' overclaim is sent back and the revision is accepted", async () => {
  const root = await scratchRoot();
  const res = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: await scripted("desktop", root) });
  assert.equal(res.status, "accepted");

  const evs = await events(res.runDir);
  const first = evs.find((e) => e.type === "review.decided");
  assert.equal(first.decision, "requestChanges");
  assert.equal(first.reviewed, "draft.a1");
  assert.match(first.findings.join(" "), /planned and not yet available/);

  const draft = await readFile(join(res.runDir, "draft.md"), "utf8");
  assert.doesNotMatch(draft, /any device/i);
  assert.match(draft, /On desktop, reopen the editor and choose Recover draft\./);

  const receipt = await readJson(join(res.runDir, "receipt.json"));
  assert.equal(receipt.accepted.attemptId, "draft.a2");
  assert.equal(receipt.accepted.sha256, sha256(draft));
  assert.equal(receipt.acceptance.familiar, "nova");
  assert.equal(receipt.acceptance.reviewed, "draft.a2");
});

test("desktop: every accepted claim traces to a verbatim source passage", async () => {
  const root = await scratchRoot();
  const res = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: await scripted("desktop", root) });
  const draft = await readFile(join(res.runDir, "draft.md"), "utf8");
  const { claims, draftAttempt } = await readJson(join(res.runDir, "claims.json"));
  const sources = {
    "desktop-release": await readFile(join(root, "sources/desktop-release.md"), "utf8"),
    "mobile-roadmap": await readFile(join(root, "sources/mobile-roadmap.md"), "utf8"),
  };
  assert.equal(draftAttempt, "draft.a2");
  assert.deepEqual(checkClaims(draft, claims, sources), []);
  // Planned stays planned: every mobile claim cites the roadmap.
  for (const c of claims) if (/iOS|Android|mobile/.test(c.text)) assert.equal(c.sourceId, "mobile-roadmap");
});

test("mobile: changing the audience changes the lead, and runs keep their own briefs", async () => {
  const root = await scratchRoot();
  const desktop = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: await scripted("desktop", root) });

  const briefPath = join(root, "brief.md");
  const brief = await readFile(briefPath, "utf8");
  await writeFile(
    briefPath,
    brief.replace(/^Audience: .*$/m, "Audience: people trying the editor for the first time on mobile"),
  );
  const mobile = await runWorkflow({ root, workflow, bindings: BINDINGS, executor: await scripted("mobile", root) });
  assert.equal(mobile.status, "accepted");

  const draft = await readFile(join(mobile.runDir, "draft.md"), "utf8");
  const lead = draft.split("\n").filter((l) => l.trim()).slice(0, 2).join(" ");
  assert.match(lead, /planned/i);

  assert.match(await readFile(join(desktop.runDir, "brief.md"), "utf8"), /on desktop/);
  assert.match(await readFile(join(mobile.runDir, "brief.md"), "utf8"), /^Audience: .*on mobile$/m);
});
