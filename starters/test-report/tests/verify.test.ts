import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { verifyReport } from "../src/verify.ts";

const raw = await readFile(new URL("../results.json", import.meta.url), "utf8");
const [pass, fail] = JSON.parse(raw);

test("both recorded cases can be reported in any order", () => {
  assert.deepEqual(verifyReport(raw, JSON.stringify([fail, pass])), []);
});

for (const [name, report] of Object.entries({
  invented: [pass, fail, {id: "extra", outcome: "passed"}],
  changed: [pass, {...fail, outcome: "passed"}],
  missing: [pass],
  repeated: [pass, fail, fail],
  commentary: [pass, {...fail, summary: "everything passed"}],
})) {
  test(`refuses ${name} report`, () => assert.ok(verifyReport(raw, JSON.stringify(report)).length));
}
