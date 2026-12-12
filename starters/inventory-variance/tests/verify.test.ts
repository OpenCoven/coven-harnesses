import assert from "node:assert/strict";
import test from "node:test";
import { verifyVariance } from "../src/verify.ts";

const expected = JSON.stringify([
  { sku: "A", quantity: 10 },
  { sku: "B", quantity: 8 },
  { sku: "C", quantity: 3 },
]);
const counted = JSON.stringify([
  { sku: "A", quantity: 10 },
  { sku: "B", quantity: 5 },
  { sku: "C", quantity: 5 },
  { sku: "D", quantity: 4 },
]);
const shortage = { sku: "B", variance: -3 };
const surplus = { sku: "C", variance: 2 };
const unexpected = { sku: "D", variance: 4 };
const correct = [shortage, surplus, unexpected];

test("compares signed variances by SKU regardless of order", () => {
  assert.deepEqual(verifyVariance(expected, counted, JSON.stringify([unexpected, shortage, surplus])), []);
});

test("a missing count means zero and matching inputs require an empty array", () => {
  const one = '[{"sku":"E","quantity":7}]';
  assert.deepEqual(verifyVariance(one, "[]", '[{"sku":"E","variance":-7}]'), []);
  assert.deepEqual(verifyVariance(one, one, "[]"), []);
});

for (const [name, report] of Object.entries({
  missing: [surplus, unexpected],
  duplicate: [...correct, shortage],
  invented: [...correct, { sku: "X", variance: 1 }],
  unchanged: [...correct, { sku: "A", variance: 0 }],
  sign: [{ ...shortage, variance: 3 }, surplus, unexpected],
  extraField: [{ ...shortage, note: "check" }, surplus, unexpected],
  stringVariance: [{ ...shortage, variance: "-3" }, surplus, unexpected],
})) {
  test(`rejects invalid report: ${name}`, () => {
    assert.ok(verifyVariance(expected, counted, JSON.stringify(report)).length);
  });
}

test("rejects malformed inputs on either side even if the totals would match", () => {
  const invalid = [
    "bad JSON", "{}", "[null]", '[{"sku":" ","quantity":1}]',
    '[{"sku":"A","quantity":2},{"sku":"A","quantity":2}]',
    ...[-1, 1.5, "2", null, Number.MAX_SAFE_INTEGER + 1].map(quantity => JSON.stringify([{ sku: "A", quantity }])),
  ];
  for (const raw of invalid) {
    assert.match(verifyVariance(raw, "[]", "[]")[0], /expected/);
    assert.match(verifyVariance("[]", raw, "[]")[0], /counted/);
  }
});
