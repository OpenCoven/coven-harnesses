import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CovenExecutor, parseCovenResult } from "../../host/executors.ts";
import { matchesNative, qualifyTextOnly, supported } from "../../host/qualification.ts";

const init = { type: "system", subtype: "init", session_id: "one", tools: [], permissionMode: "plan",
  claude_code_version: "2.1.346", model: "claude-opus-5-5" };
const outer = { type: "system", subtype: "init", session_id: "one", permission: "read-only", tools: [] };
const end = { type: "result", subtype: "success", session_id: "one", is_error: false, result: "ready" };
const stream = (...events) => events.map(e => JSON.stringify(e)).join("\n");

test("native restrictions, session and terminal must agree", () => {
  for (const events of [
    [{ ...init, tools: ["Write"] }, end],
    [init, { type: "assistant", message: { content: [{ type: "tool_use" }] } }, end],
    [init, { ...end, session_id: "two" }],
    [init, init, end],
    [{ ...outer, permission: "write" }, init, end],
    [init, end, { ...end, result: "different" }],
    [init, end, { ...end, result: undefined, is_error: true }],
  ]) assert.equal(parseCovenResult(stream(...events), true), null);
});

test("a changed recipe between attempts prevents launch until restored", async t => {
  const dir = mkdtempSync(join(tmpdir(), "runtime-"));
  const original = process.env.PATH;
  t.after(() => {
    process.env.PATH = original;
    rmSync(dir, { recursive: true, force: true });
  });
  const manifest = join(dir, "profile.json");
  const recipe = readFileSync(new URL("../../profiles/claude-text.json", import.meta.url));
  writeFileSync(manifest, recipe);
  const list = [{ id: "claude-text", source: "manifest", available: true, executable: "claude",
    capabilities: { stream: true }, manifest_path: manifest }];
  writeFileSync(join(dir, "claude"), '#!/bin/sh\necho "2.1.346 (Claude Code)"\n', { mode: 0o700 });
  writeFileSync(join(dir, "list"), JSON.stringify(list));
  writeFileSync(join(dir, "coven"), `#!/bin/sh
case "$1" in
  adapter) /bin/cat "$PATH/list" ;;
  --version) echo 'coven v0.5.3' ;;
  run) echo run >> "$PATH/calls"
    /bin/cat "$PATH/stream" ;;
  *) exit 2 ;;
esac
`, { mode: 0o700 });
  process.env.PATH = dir;
  const harness = "claude-text";
  const { observed, ok } = await qualifyTextOnly(harness);
  assert.ok(ok);
  assert.equal(supported({ ...observed, coven: "coven v0.5.2" }), false);
  const executor = new CovenExecutor({ harness, cwd: dir, preflight: observed, requireTextOnly: true });
  const execute = () => executor.execute({ workflow: "test", allowedEffects: [], inputs: {} }, new AbortController().signal);
  assert.equal(parseCovenResult(stream(init, end), true, true), null);
  writeFileSync(join(dir, "stream"), stream(outer, init, end));
  assert.equal((await execute()).nativeRuntime.version, "2.1.346");
  writeFileSync(manifest, recipe + " ");
  await assert.rejects(execute(), /Runtime changed/);
  assert.equal(readFileSync(join(dir, "calls"), "utf8"), "run\n");
  writeFileSync(manifest, recipe);
  assert.equal((await execute()).text, "ready");
  writeFileSync(join(dir, "stream"), stream(outer, { ...init, claude_code_version: "2.1.345" }, end));
  await assert.rejects(execute(), /Native runtime evidence/);
});

test("Copilot 1.0.125 is specific to the verified CLI, manifest and native model", () => {
  const current = { profile: "copilot-text", coven: "coven v0.5.3", backend: "GitHub Copilot CLI 1.0.125.",
    manifestSha256: "051619c2bfbeba88f3438ab588592000c30616eef2240abd307fdc44d579215e" };
  assert.ok(supported(current));
  for (const coven of ["coven v0.5.2", "coven v0.5.30", "coven v0.5.3-dev"]) {
    assert.equal(supported({ ...current, coven }), false);
  }
  assert.equal(supported({ ...current, manifestSha256: "changed" }), false);
  const native = { model: "gpt-5.6-sol", version: "1.0.125" };
  assert.ok(matchesNative(current, native));
  assert.equal(matchesNative(current, { ...native, version: "1.0.119" }), false);
  assert.equal(matchesNative(current, { ...native, model: "other" }), false);
});
