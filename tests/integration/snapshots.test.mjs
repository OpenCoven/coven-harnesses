import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

function inventory(dir) {
  return Object.fromEntries(readdirSync(dir, { recursive: true }).sort().map(name => {
    const file = join(dir, name);
    return [name, statSync(file).isDirectory() ? "directory" : createHash("sha256").update(readFileSync(file)).digest("hex")];
  }));
}

function setup(t, name) {
  const home = mkdtempSync(join(tmpdir(), "resume-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, "project");
  function command(args, status = 0) {
    const result = spawnSync(process.execPath, args, {
      cwd: args[1] === "create" ? new URL("../../", import.meta.url) : cwd,
      encoding: "utf8", env: { COVEN_HOME: home, HOME: home, PATH: home },
    });
    assert.equal(result.status, status, result.stderr || result.stdout);
    if (args.includes("--json")) return JSON.parse(result.stdout);
  }
  const shipment = name === "shipment";
  command(["harness.mjs", "create", ...(shipment ? ["inventory-variance", cwd, "--name", name] : [name, cwd])]);
  const root = join(cwd, "starters", name);
  if (shipment) cpSync(new URL("./fixtures/shipment/", import.meta.url), root, { recursive: true });
  const run = ["harness.mjs", "run", name, "--json"];
  const { runDir: dir, runId } = command(run);
  const inspect = () => command(["shared/qualify.mjs", name, "--run-dir", dir, "--json"]);
  inspect();
  const control = inventory(dir);
  const copy = join(home, "control");
  cpSync(dir, copy, { recursive: true });
  const resume = [...run, "--resume", runId];
  function refuse(pattern) {
    const before = inventory(dir);
    for (let i = 0; i < 2; i++) {
      let result;
      try {
        result = command(resume, 1);
      } finally {
        assert.deepEqual(inventory(dir), before);
      }
      assert.match(result.error, pattern);
    }
  }
  function checkAccepted() {
    const before = inventory(dir);
    for (let i = 0; i < 2; i++) {
      assert.equal(command(resume).status, "accepted");
    }
    assert.deepEqual(inventory(copy), control);
  }
  return { dir, root, control, refuse, checkAccepted, resume, command };
}

for (const [name, file] of Object.entries({
  "article-harness": "sources/mobile-roadmap.md", "test-report": "results.json",
  "inventory-variance": "counted.json", shipment: "expected.json",
})) {
  test(name + " validates accepted snapshots independently of project edits", t => {
    const { dir, root, refuse, checkAccepted } = setup(t, name);
    const saved = join(dir, "inputs", file);
    const original = readFileSync(saved);
    appendFileSync(join(root, file), "\n");
    appendFileSync(saved, "\n");
    refuse(/input snapshot .*does not match/);
    rmSync(saved);
    refuse(/input snapshot .*missing/);
    writeFileSync(saved, original);
    checkAccepted();
  });
}

test("resume requires the complete input digest manifest", t => {
  const { dir, refuse, checkAccepted } = setup(t, "inventory-variance");
  const journal = join(dir, "events.jsonl");
  const original = readFileSync(journal, "utf8");
  const [first, ...rest] = original.split("\n");
  const start = JSON.parse(first);
  for (const [inputs, error] of [
    [undefined, /input digest manifest/],
    [null, /input digest manifest/],
    [[], /input digest manifest/],
    [{ counted: start.inputs.counted }, /missing input digest .*expected/],
    [{ ...start.inputs, extra: createHash("sha256").digest("hex") }, /unexpected input digest/],
    [{ ...start.inputs, counted: start.inputs.expected }, /input snapshot .*counted.*does not match/],
  ]) {
    writeFileSync(journal, [JSON.stringify({ ...start, inputs }), ...rest].join("\n"));
    refuse(error);
  }
  writeFileSync(journal, original);
  checkAccepted();
});

for (const staged of [true, false]) {
  test(staged ? "validate before receipt promotion" : "validate before tail repair and budget extension", t => {
    const { dir, root, control, refuse, resume, command, checkAccepted } = setup(t, "test-report");
    const journal = join(dir, "events.jsonl");
    const saved = join(dir, "inputs/results.json");
    const original = readFileSync(saved);
    if (staged) {
      mkdirSync(join(dir, ".staged"), { recursive: true });
      renameSync(join(dir, "receipt.json"), join(dir, ".staged/receipt.json"));
    } else {
      for (const file of ["receipt.json", "report.json", "attempts/verify.a1.out"]) rmSync(join(dir, file));
      const lines = readFileSync(journal, "utf8").split("\n");
      assert.equal(JSON.parse(lines[3]).attemptId, "verify.a1");
      writeFileSync(journal, lines.slice(0, 4).join("\n") + '\n{"type":');
      resume.push("--extend-deadline", "10");
    }
    appendFileSync(saved, "\n");
    refuse(/input snapshot .*does not match/);
    rmSync(saved);
    refuse(/input snapshot .*missing/);
    writeFileSync(saved, original);
    writeFileSync(join(root, "results.json"), "changed");
    assert.equal(command(resume).status, "accepted");
    if (staged) {
      assert.deepEqual(inventory(dir), control);
    } else {
      const events = readFileSync(journal, "utf8").trim().split("\n").map(JSON.parse);
      const of = type => events.filter(e => e.type === type);
      assert.deepEqual(of("attempt.dispatched").map(e => e.attemptId), ["summarize.a1", "verify.a1", "verify.a2"]);
      assert.deepEqual(of("attempt.abandoned").map(e => e.attemptId), ["verify.a1"]);
      assert.deepEqual(of("run.deadline-extended").map(e => e.byMs), [600000]);
      assert.deepEqual(of("run.resumed").map(e => e.reused), [["summarize.a1"]]);
      assert.equal(of("run.resumed")[0].droppedTail, '{"type":');
      assert.equal(of("run.accepted").length, 1);
      resume.splice(-2);
    }
    checkAccepted();
  });
}
