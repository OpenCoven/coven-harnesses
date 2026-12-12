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
node shared/qualify.mjs stock-check --json
```

Open `variance.json` and `receipt.json` in the reported run directory. The verifier compares two stock lists and accepts only the signed differences. Try [changing a count](starters/inventory-variance/README.md) and follow [the builder guide](AGENTS.md) to customize the rules.

To keep a starter's name, omit `--name`. For example, run `node harness.mjs create test-report ../my-harness` from the checkout, then `node harness.mjs verify test-report` from the copy.

For a new executable that Coven launches, define a runtime manifest, validate it with `conjure validate`, and probe the binary with `conjure test`. The schema and registry are owned by [coven-runtimes](https://github.com/OpenCoven/coven-runtimes).

## Run a named workflow live

These text-only combinations passed on macOS 27.2.1 arm64 with Node 24.22.0 and Coven Code engine 0.9.4. Both the CLI and installed Cave 0.5.24 terminal ran the same standalone stock-check project and a test-report copy. Each inventory combination passed signed variance verification, SIGINT cancellation, interrupted review replacement, refusal after a runtime change and saved-run inspection. Interrupted ledger rows can remain running after replacement ([#7](https://github.com/OpenCoven/coven-harnesses/issues/7)). Authenticated Linux qualification remains open.

| Coven CLI | claude-text | copilot-text |
| --- | --- | --- |
| 0.5.3 | Claude Code 2.1.346 | Copilot CLI 1.0.119 |
| 0.5.2 | Claude Code 2.1.345 | Copilot CLI 1.0.119 |

The native streams reported Claude Opus 5.5 and GPT-5.6 Sol respectively. Copilot 1.0.103 and 1.0.107 omitted the required session start. Select 1.0.119 on a project-local PATH or use the matching Claude version. Keep a separate authenticated `COVEN_HOME` per CLI version. Opening a 0.5.2 ledger directly with 0.5.3 can make it unreadable to 0.5.2.

From the standalone directory, copy `starters/stock-check/coven.bindings.json` to `operator.bindings.json`, set the inventory capability to an eligible familiar and set `harness` to the selected profile. For Claude, run these commands and set `runDir` to the directory reported by the run before inspecting it.

```sh
export COVEN_HARNESS_ADAPTER_MANIFEST="$PWD/shared/profiles/claude-text.json"
node harness.mjs preview stock-check --executor coven --bindings operator.bindings.json --json
node harness.mjs run stock-check --executor coven --bindings operator.bindings.json --json
node shared/qualify.mjs stock-check --run-dir "$runDir" --json
```

See the [copied guide](AGENTS.md) for refusal and resume instructions and the [qualification reference](docs/qualification/portable-command.md) for the evidence returned.

For authenticated cancellation, interruption and daemon recovery checks, follow the [live qualification guide](docs/qualification/live-recovery.md).

## Starters

| Starter | What it shows | Status |
|---|---|---|
| [`starters/inventory-variance`](starters/inventory-variance) | Compare expected and counted quantities, review differences and verify the exact export | [Offline and live inventory](docs/qualification/inventory-variance.md) |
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
