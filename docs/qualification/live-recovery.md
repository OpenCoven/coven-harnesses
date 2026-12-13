# Live workflow recovery

Use this command to test a two-step text-only starter with one producer and one reviewer on macOS or Linux. It runs real providers, consumes the operator’s quota and intentionally interrupts work. Normal tests and `shared/qualify.mjs` stay offline unless you explicitly select live evidence for inspection.

For a provider-free test of daemon startup and restart, see [Verify native session recovery](native-recovery.md).

## Run a matrix

Use Node 22.18 or newer. Create a fresh standalone copy from the checkout. For a report, substitute `test-report` for `inventory-variance`. The command reads the review, return step, capabilities and export names from the copied workflow.

```sh
node harness.mjs create inventory-variance ../recovery-project
cd ../recovery-project
workflow=$(basename starters/*)
node harness.mjs preview "$workflow" --json
node --test "starters/$workflow/tests/*.test.ts"
node harness.mjs verify "$workflow"
node shared/qualify.mjs "$workflow" --json
```

Prepare a private template directory containing a minimal local `config.toml` and an authorized `familiars.toml` roster. Keep authentication in the provider environment. Copy the starter bindings outside the project, map each capability to an eligible familiar and set `harness` to the selected profile. Use the same project files and inputs across surfaces. Repeat in the installed Cave terminal with a different destination. Select a binary under test by putting its directory first on this shell’s PATH.

```sh
profile=claude-text
template="$HOME/qualification-template"
bindings="$template/$profile.json"
out=$(mktemp -d)/matrix
node shared/live.mjs "$workflow" --live --profile "$profile" --bindings "$bindings" --state "$template" --evidence "$out" --scenario all
```

Use `copilot-text` for Copilot. Preview applies the same version, manifest and capability checks as a normal dispatch. Each invocation creates its own private home under /tmp and copies only the two TOML files. The driver ignores inherited COVEN_ settings. It uses PATH and existing provider authentication. Keep the template, home, command output and evidence private. They can contain identities, transcripts and machine paths.

| Scenario | Required observation |
|---|---|
| refusal | An unsupported binding and a changed manifest each fail with no run directory or new ledger ID. |
| success | The independent inspector verifies the receipt, exported bytes, attempt history and completed native sessions. |
| cancel | SIGINT during production ends the workflow with exit 2, no acceptance, no receipt and no export. Native status is recorded separately. |
| resume | SIGKILL of the owned workflow group during review leaves a reusable producer. The original run abandons the interrupted review and accepts once with a new reviewer attempt. |
| reconcile | A separate suspended CLI control stays running through interruption, resume, vacuum and daemon startup. The interrupted review becomes terminal. The control completes with exit zero after release. |

Select an individual row with `--scenario`. The full matrix stops at the first failure. Exit 1 and the stderr matrix identify a failed gate. JSON goes to stdout. The driver checkpoints `summary.json` using atomic replacement and refuses to reuse a destination. It signals only children or groups it launched. The reconciliation test stops the disposable daemon and releases its control even after an assertion fails. A forced kill of the driver itself can bypass cleanup. Inspect the recorded home and process ownership before manual intervention.

To inspect an accepted run again, use the home and run directory from the summary. This reads current ledger status. The observations in the summary preserve earlier states.

```sh
export COVEN_HOME=$(node -p 'require(process.argv[1]).home' "$out/summary.json")
run=$(node -p 'require(process.argv[1]).results.reconcile.receipt.runDir' "$out/summary.json")
node shared/qualify.mjs "$workflow" --run-dir "$run" --json
```

## Released behavior

Coven CLI 0.5.3 on macOS arm64 marked both the dead review and the live control orphaned at startup. Releasing the control allowed it to finish normally. A final ledger snapshot alone misses the false orphan. Keep [#7](https://github.com/OpenCoven/coven-harnesses/issues/7) open until a released binary passes the control check. The [merged correction](native-recovery.md#observed-results) passed the paired regression. The [authenticated source checks](native-recovery.md#authenticated-source-checks) used private copies because the shipped profiles reject source versions. The harness never repairs ledger records.

### macOS matrix for Coven 0.5.3

The CLI and installed Cave 0.5.24 terminal ran the same standalone inventory project on macOS 27.2.1 arm64 with Node 24.22.0 and engine 0.9.4. Both providers also exercised the report through the CLI. All accepted inventory exports contained exactly B = −3, C = +2 and D = +4. The unchanged A entry was absent.

| Backend | Receipt, refusal and workflow cancellation | Native state after cancellation | Replacement review | Control at daemon startup |
|---|---|---|---|---|
| Claude Code 2.1.346 | Passed | Failed | Passed | Falsely orphaned |
| Copilot CLI 1.0.125, GPT-5.6 Sol | Passed | Running at observation | Passed | Falsely orphaned |

Claude supplied an empty tool list, read-only envelope and native plan mode. Copilot supplied an independent session ID, selected model, successful final call, empty tool checkpoint, no tool requests and an exit-zero result. The effective recipe digests were unchanged. Copilot 1.0.125 is qualified only with CLI 0.5.3. The 1.0.107 default lacked the required native start record. A provider returning text alone cannot establish eligibility.

On CLI 0.5.2, the report also passed refusal, success, cancellation and replacement with Claude 2.1.345 and Copilot 1.0.119. Both controls were falsely orphaned. Ubuntu 24.04 arm64 passed the synthetic recovery test and offline inventory qualification. No authenticated Linux result is claimed.
