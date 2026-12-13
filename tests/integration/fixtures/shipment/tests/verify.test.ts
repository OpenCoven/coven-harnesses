import test from "node:test";
import assert from "node:assert/strict";
import { verifyBalance } from "../src/verify.ts";

test("preserves signed surplus", () => {
  const inputs = { sent: "[]", received: '[{"parcel":"A","units":2}]' };
  assert.deepEqual(verifyBalance(inputs, '{"sent":0,"received":2,"missing":-2}'), []);
  assert.ok(verifyBalance(inputs, '{"sent":0,"received":2,"missing":2}').length);
});
