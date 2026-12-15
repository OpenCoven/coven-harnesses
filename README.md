# coven-harnesses

Harnesses compatible with the OpenCoven substrate.

A harness turns a domain brief into a recoverable run across familiars. The domain declares the *capabilities* it needs. The operator's Coven decides *which* familiars do the work. A shared host owns IDs, attempts, receipts, recovery and acceptance checks.

[Documentation](docs/README.md) · [Quickstart](#build-a-harness) · [Hands-on tutorial](docs/first-workflow.md) · [Illustrated walkthrough](docs/architecture/how-a-harness-works.md)

## Who owns each decision?

Use this map to locate a change before editing a workflow or adding an executable runtime. Run the same project from the CLI or the installed Cave terminal.

```mermaid
---
config:
  flowchart:
    subGraphTitleMargin: {top: 4, bottom: 12}
    padding: 8
    nodeSpacing: 22
    rankSpacing: 32
    wrappingWidth: 140
---
flowchart TB
    subgraph domain["Domain starter"]
        rule["Steps + policy"]
    end
    subgraph operator["Operator"]
        choice["Bindings + grants"]
    end
    rule --> entry
    choice --> entry
    entry["CLI or Cave"]
    entry --> shared
    subgraph shared["Shared host"]
        plan["Bind capabilities"]
        plan -->|Offline| trace["ScriptedExecutor"]
        plan -->|Live| live["CovenExecutor"]
    end
    subgraph substrate["Coven substrate"]
        cli["Enforce access"]
    end
    subgraph provider["External backend"]
        runtime["Runtime binary"]
    end
    live -->|coven run| substrate
    substrate --> provider
    trace -->|Recorded turns| check
    provider -->|Native evidence| check
    check["Host verifies"] --> files["Artifact + receipt"]
```

A workflow requests capabilities. The operator decides who may exercise them, and Coven enforces access. The [executors](shared/host/executors.ts) supply responses to the same [host](shared/host/runner.ts). Only the host commits the output that passed the domain checks.

## Build a harness

Use Node 22.18 or later. Create a standalone inventory workflow with your own name and verify it offline. Choose a new directory for each copy.

```sh
node harness.mjs create inventory-variance ../stock-check --name stock-check
cd ../stock-check
node harness.mjs preview stock-check --json
node harness.mjs verify stock-check
node shared/qualify.mjs stock-check --json
node shared/conformance.mjs stock-check --json
```

Use [offline conformance](AGENTS.md#check-offline-conformance) after editing a workflow. It checks the plan and recorded run, repeats inspection and resume, and confirms the inspector rejects a changed copy. The [shipment integration example](tests/integration/shipment.test.mjs) derives a second project with parallel totals, a correction and a deliberately wrong approval.

Open `variance.json` and `receipt.json` in the reported run directory. The verifier compares two stock lists and accepts only the signed differences. Try [changing a count](starters/inventory-variance/README.md) and follow [the builder guide](AGENTS.md) to customize the rules.

To keep a starter's name, omit `--name`. For example, run `node harness.mjs create test-report ../my-harness` from the checkout, then `node harness.mjs verify test-report` from the copy.

For a new executable that Coven launches, define a runtime manifest, validate it with `conjure validate`, and probe the binary with `conjure test`. The schema and registry are owned by [coven-runtimes](https://github.com/OpenCoven/coven-runtimes).

## Run a named workflow live

These text-only combinations passed workflow qualification on macOS 27.2.1 arm64 with Node 24.22.0 and Coven Code engine 0.9.4. The CLI and installed Cave 0.5.24 terminal ran the named stock-check project and test-report with the original four combinations. Copilot 1.0.125 ran inventory-variance on both surfaces and test-report through the CLI. See the [recovery matrix](docs/qualification/live-recovery.md) for interruption and native status results. Authenticated Linux qualification remains open.

| Coven CLI | claude-text | copilot-text |
| --- | --- | --- |
| 0.5.3 | Claude Code 2.1.346 | Copilot CLI 1.0.119 or 1.0.125 |
| 0.5.2 | Claude Code 2.1.345 | Copilot CLI 1.0.119 |

The native streams reported Claude Opus 5.5 and GPT-5.6 Sol respectively. Copilot 1.0.103 and 1.0.107 omitted the required session start. Select a version from the table on a project-local PATH or use the matching Claude version. Keep a separate authenticated `COVEN_HOME` per CLI version. Opening a 0.5.2 ledger directly with 0.5.3 can make it unreadable to 0.5.2.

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

Run `node --test tests/builder/guide.test.mjs` to check the diagram structure and guide links in this checkout and its generated projects. For a visual check, render the four Mermaid fences in light and dark themes at phone and desktop widths.

## Design

- [Canonical harness template proposal](docs/proposals/canonical-harness-template.md): who owns what, the builder's first five minutes, and the pilot and acceptance plan.
- [`article-workflow.sketch.ts`](docs/proposals/article-workflow.sketch.ts): the original workflow sketch the starter implements.

Ownership in brief: Psyche defines task and recovery semantics. The Familiar Contract and the local Coven own identity. coven-threads and the daemon own protected authority. coven and the SDK own execution. A starter owns only its domain workflow, and it never creates identities or grants itself authority.
