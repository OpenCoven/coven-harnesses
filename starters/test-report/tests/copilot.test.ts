import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseCopilotResult } from "../../../shared/host/copilot.ts";

const fixture = readFileSync(new URL("../fixtures/copilot-turn.jsonl", import.meta.url), "utf8");
const ledger = "d6f1d814-009b-4845-903d-e2a4117a9490";
const native = "7f486a5b-a1c1-4895-8dbf-4d64f1e3fae0";

function envelope(turn: string, changes = {}) {
  const frames = [
    {type: "system", subtype: "init", permission: "read-only"},
    {type: "output", text: "\r\n^D\b\b" + turn.slice(0, 13)},
    {type: "output", text: turn.slice(13)},
    {type: "result", subtype: "success", is_error: false, ...changes},
  ];
  return frames.map(frame => JSON.stringify({session_id: ledger, ...frame})).join("\n");
}

test("Copilot PTY chunks bind the native final answer to both session IDs", () => {
  assert.deepEqual(parseCopilotResult(envelope(fixture)), {text: "READY", sessionId: ledger, backendSessionId: native, nativeRuntime: { version: "1.0.119", model: "gpt-5.6-sol" }});
});

test("Copilot refuses missing or contradictory native evidence", () => {
  const rows = fixture.trim().split("\n");
  for (const type of ["result", "model.call_finished", "model.call_final_result", "session.usage_checkpoint", "assistant.message"]) {
    const missing = rows.filter(line => JSON.parse(line).type !== type).join("\n");
    assert.equal(parseCopilotResult(envelope(missing)), null, type);
  }
  for (const turn of [
    fixture.replace('"exitCode": 0', '"exitCode": 1'),
    fixture.replace('"result": "success"', '"result": "error"'),
    fixture.replace(native, "unrelated-native-session"),
    fixture.replace('"tools": []', '"tools": ["view"]'),
    fixture.replace('"toolRequests": []', '"toolRequests": ["view"]'),
    [...rows.slice(0, -1), rows.at(-1), rows.at(-1)].join("\n"),
  ]) assert.equal(parseCopilotResult(envelope(turn)), null);
  for (const change of [{is_error: true}, {session_id: native}, {harness_session_id: ledger}]) {
    assert.equal(parseCopilotResult(envelope(fixture, change)), null);
  }
});

test("the 1.0.125 protocol still requires distinct identities and empty tools", () => {
  const updated = fixture.replaceAll("1.0.119", "1.0.125");
  assert.equal(parseCopilotResult(envelope(updated))?.nativeRuntime?.version, "1.0.125");
  for (const turn of [
    updated.replaceAll(native, ledger),
    updated.replace("1.0.125", "1.0.126"),
    updated.replace('"tools": []', '"tools": ["view"]'),
  ]) assert.equal(parseCopilotResult(envelope(turn)), null);
  assert.equal(parseCopilotResult(envelope(fixture.replaceAll(native, ledger))), null);
});
