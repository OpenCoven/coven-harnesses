# coven-harnesses

Harnesses compatible with the OpenCoven substrate.

A harness turns a domain brief into a recoverable run across familiars. The domain declares the *capabilities* it needs. The operator's Coven decides *which* familiars do the work. A shared host owns IDs, attempts, receipts, recovery and acceptance checks.

## Build a harness

Use Node 22.18 or later. Create a standalone inventory workflow with your own name and verify it offline. Choose a new directory for each copy.

```sh
node harness.mjs create inventory-variance ../stock-check --name stock-check
cd ../stock-check
node harness.mjs preview stock-check --json
node harness.mjs verify stock-check
```

Open `variance.json` and `receipt.json` in the reported run directory. The verifier compares two stock lists and accepts only the signed differences. Try [changing a count](starters/inventory-variance/README.md) and follow [the builder guide](AGENTS.md) to customize the rules.

To keep a starter's name, omit `--name`. For example, run `node harness.mjs create test-report ../my-harness` from the checkout, then `node harness.mjs verify test-report` from the copy.

For a new executable that Coven launches, define a runtime manifest, validate it with `conjure validate`, and probe the binary with `conjure test`. The schema and registry are owned by [coven-runtimes](https://github.com/OpenCoven/coven-runtimes).

For authenticated cancellation, interruption and daemon recovery checks, follow the [live qualification guide](docs/qualification/live-recovery.md).

## Starters

| Starter | What it shows | Status |
|---|---|---|
| [`starters/inventory-variance`](starters/inventory-variance) | Compare expected and counted quantities, review differences and verify the exact export | Offline example with a recorded review |
| [`starters/test-report`](starters/test-report) | One familiar reports recorded outcomes and the host verifies every case | [Claude and Copilot on CLI and Cave](docs/qualification/second-runtime.md) |
| [`starters/article-harness`](starters/article-harness) | Source review and drafting run in parallel; a coordinator sends work back for revision and accepts only claims traced to verbatim sources | v0.1: offline demo and tests verified; live `coven run` dispatch verified three times, including an isolated-home kill and resume and a shared-home run |

```sh
cd starters/article-harness
npm run preview && npm run demo && npm test
```

None of the three needs a Coven or an install: the preview and demo use a bundled demo roster and a recorded trace.

## Design

- [Canonical harness template proposal](docs/proposals/canonical-harness-template.md): who owns what, the builder's first five minutes, and the pilot and acceptance plan.
- [`article-workflow.sketch.ts`](docs/proposals/article-workflow.sketch.ts): the original workflow sketch the starter implements.

Ownership in brief: Psyche defines task and recovery semantics. The Familiar Contract and the local Coven own identity. coven-threads and the daemon own protected authority. coven and the SDK own execution. A starter owns only its domain workflow, and it never creates identities or grants itself authority.
