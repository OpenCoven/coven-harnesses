// The CLI as a builder first meets it. Every test runs with COVEN_HOME pointed
// at a folder that does not exist, so nothing here depends on the machine
// having a Coven.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROOT, loadTrace } from "./helpers.ts";

interface Sandbox {
  dir: string;
  home: string;
  runs: string;
}

async function sandbox(): Promise<Sandbox> {
  const dir = await mkdtemp(join(tmpdir(), "article-harness-cli-"));
  return { dir, home: join(dir, "no-coven-here"), runs: join(dir, "runs") };
}

function cli(box: Sandbox, ...args: string[]) {
  const res = spawnSync(process.execPath, [join(ROOT, "src", "cli.ts"), ...args, "--runs-dir", box.runs], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, COVEN_HOME: box.home, NODE_NO_WARNINGS: "1" },
  });
  return { code: res.status, out: res.stdout, err: res.stderr };
}

test("the offline preview, demo and show need no Coven on the machine", async () => {
  const box = await sandbox();

  const preview = cli(box, "preview");
  assert.equal(preview.code, 0, preview.out + preview.err);
  assert.match(preview.out, /source-review\s+-> Sage \(sage\)/);
  assert.match(preview.out, /Roster: .*fixtures.familiars\.toml \(bundled demo roster\)/);

  const demo = cli(box, "run", "--executor", "scripted");
  assert.equal(demo.code, 0, demo.out + demo.err);
  const runId = /^(run-\S+)\s+accepted$/m.exec(demo.out)?.[1];
  assert.ok(runId, demo.out);

  const show = cli(box, "show", runId);
  assert.equal(show.code, 0, show.out + show.err);
  assert.match(show.out, /run\.accepted/);

  // A journal whose last line was torn by a kill is still readable.
  await appendFile(join(box.runs, runId, "events.jsonl"), '{"t":"2026-12-09T00:00:00.000Z","ty');
  const torn = cli(box, "show", runId);
  assert.equal(torn.code, 0, torn.out + torn.err);
  assert.match(torn.out, /run\.accepted/);
});

test("run --resume picks up the executor the run started with, and refuses another", async () => {
  const box = await sandbox();
  const desktop = await loadTrace("desktop");
  const tracePath = join(box.dir, "custom.trace.json");

  // Start with a trace that is not the default one, and die at the review.
  await writeFile(tracePath, JSON.stringify({ steps: { ...desktop.steps, review: [{ fail: "killed" }] } }));
  const first = cli(box, "run", "--executor", "scripted", "--trace", tracePath);
  assert.equal(first.code, 2, first.out + first.err);
  const runId = /^(run-\S+)\s+interrupted/m.exec(first.out)?.[1];
  assert.ok(runId, first.out);
  assert.match(first.out, new RegExp(`Resume with: node src/cli\\.ts run --resume ${runId}`));

  // A live executor cannot take over a run the scripted executor started.
  const live = cli(box, "run", "--resume", runId, "--executor", "coven", "--roster", join(ROOT, "fixtures", "familiars.toml"));
  assert.equal(live.code, 1, live.out + live.err);
  assert.match(live.err, /started with executor "scripted:.*custom\.trace\.json" and cannot be resumed with "coven:claude"/);

  // With no --executor and no --trace, the resume uses the journaled ones.
  const [requestChanges, accept] = desktop.steps.review;
  await writeFile(tracePath, JSON.stringify({ steps: { ...desktop.steps, review: [{ fail: "unused" }, requestChanges, accept] } }));
  const resumed = cli(box, "run", "--resume", runId);
  assert.equal(resumed.code, 0, resumed.out + resumed.err);
  assert.match(resumed.out, new RegExp(`^${runId}\\s+accepted$`, "m"));
});

test("a live preview reads the operator's roster and refuses to start without one", async () => {
  const box = await sandbox();
  const preview = cli(box, "preview", "--executor", "coven");
  assert.equal(preview.code, 1);
  assert.match(preview.out, /No familiar roster found/);

  const run = cli(box, "run", "--executor", "coven");
  assert.equal(run.code, 1);
  assert.match(run.err, /No familiar roster found/);
});

test("--extend-deadline is an explicit choice about one existing run", async () => {
  const box = await sandbox();
  const fresh = cli(box, "run", "--extend-deadline", "5");
  assert.equal(fresh.code, 1);
  assert.match(fresh.err, /--extend-deadline only applies to --resume/);

  const junk = cli(box, "run", "--resume", "run-x", "--extend-deadline", "soon");
  assert.equal(junk.code, 1);
  assert.match(junk.err, /--extend-deadline takes a number of minutes/);
});
