# Build and test your first workflow

Read this when you want to try a starter without a provider account or a Coven installation. You need Node.js 22.18 or newer and a trusted checkout of [coven-harnesses](https://github.com/OpenCoven/coven-harnesses). Run the shell examples in order in the same terminal.

## Create a standalone project

From the repository root, choose an unused destination. The name becomes both the starter directory inside the copy and the workflow identity in its receipts.

```sh
node harness.mjs create inventory-variance ../stock-check --name stock-check
cd ../stock-check
node harness.mjs preview stock-check --json
```

Look for the `inventory-reconciliation` capability. The producer reads expected and counted stock. The reviewer reads both lists and the producer’s proposed differences. The bundled roster supplies the offline binding.

## Check the answer

```sh
node harness.mjs verify stock-check
node --test starters/stock-check/tests/*.test.ts
```

Open `variance.json` under the printed `runDir`. B fell from eight units to five, so its variance is −3. C gained two and D gained four. A stayed at ten and should be absent. The order of the three rows does not matter.

In the same directory, compare `receipt.json` → `accepted.sha256` with the digest printed by verify. This identifies the bytes that passed review. To see how the host connects them to a specific attempt, follow the [execution diagram](architecture/how-a-harness-works.md#when-does-an-approval-become-an-export).

## Give the reviewer a wrong answer

A spreadsheet often shows a shortage as a positive quantity. This workflow requires counted minus expected. What happens if the producer reports B as +3 and the reviewer approves it?

Run this once in the new copy. It writes a second trace, leaving the passing example intact. The exclusive write protects any existing refusal example.

```sh
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
const dir = 'starters/stock-check/fixtures'
const trace = JSON.parse(readFileSync(dir + '/recorded.trace.json', 'utf8'))
const rows = trace.steps.reconcile[0].output
rows.find(row => row.sku === 'B').variance = 3
writeFileSync(dir + '/refusal.trace.json', JSON.stringify(trace, null, 2), { flag: 'wx' })
JS
node shared/conformance.mjs stock-check
```

Look for `passed domain-refusal` and `SKU B must have variance -3`. The check passes because the host recorded the approval, caught the error and withheld both `variance.json` and `receipt.json`. If the check says `inapplicable`, confirm the file is in the named starter’s `fixtures/` directory.

## Read next

- [Change a count](../starters/inventory-variance/README.md#change-a-result-offline) to make the original trace stale and fix it.
- [Save and inspect a run](commands.md#save-and-inspect-a-run) to keep the result in your project.
- [Documentation home](README.md) lists the other starters and live qualification reports. The copied project includes its own `AGENTS.md` and illustrated walkthrough for offline use.
