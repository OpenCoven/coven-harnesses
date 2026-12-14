# Qualify a standalone workflow

Use Node 22.18 or newer from the project root. Substitute your starter directory for `test-report`. The starter must expose the default workflow from `src/workflow.ts` and the named `policy` from `src/policy.ts` used by its CLI.

## Prove the recorded example

```sh
node shared/qualify.mjs test-report --json
```

This runs the project launcher’s scripted preview and offline verification in fresh temporary state. It needs no Coven installation, login, operator roster or prior run. Keep the returned `runDir` to inspect the files again. The temporary directory lasts until you or the system remove it.

## Inspect a run

Set `runDir` to the directory containing `events.jsonl`. Preserve the original run ID as the directory name when copying evidence.

```sh
node shared/qualify.mjs test-report --run-dir "$runDir" --json
```

Inspection reads the run’s snapshots and attempt outputs. It never starts or resumes the workflow, takes a run lock, repairs a journal, promotes staged files or dispatches a provider. Use a stable copy and trusted workflow and policy modules. Policy code runs locally and must be deterministic. The host parser ignores a torn final journal line. A review can repeat after a crash before commit. Exactly one `run.accepted` must bind the chosen producer and decision to the receipt and every exported file.

For a live run select the existing isolated Coven home used by the operator. For example, set the four shell variables below to the corresponding homes and run directories from your qualification session.

```sh
COVEN_HOME="$claudeHome" node shared/qualify.mjs test-report --run-dir "$claudeRun" --json
COVEN_HOME="$copilotHome" node shared/qualify.mjs test-report --run-dir "$copilotRun" --json
```

The only Coven command is `coven sessions --all --json`, including archived sessions. The selected home must contain the existing `coven.sqlite3` ledger outside the run. The inspector opens the ledger read-only with Node SQLite, backs it up to a private temporary directory and runs the query there. Even a sessions query can migrate an older database. The temporary copy is removed after the query. Allow enough temporary space for the ledger. The query has a 30 second timeout and a 32 MiB output limit. Completed attempts need unique ledger IDs, matching workflow, run and attempt labels, the recorded harness and familiar, completed status and exit code zero. Older Claude receipts can omit a provider ID. Copilot’s `backendSessionId` must be distinct from its `sessionId`. The provider ID is compared across the journal and receipt. Only the Coven ID indexes the ledger.

## Read the result

Stdout is one JSON object. Use `ok` and `outcome` for qualification. The independent `status` describes the recorded workflow, so an accepted journal can still fail inspection.

| Exit | Outcome | Meaning |
| --- | --- | --- |
| 0 | `offline-pass` | The scripted run and its exported bytes verified. |
| 0 | `live-verified` | The exported run verified and every completed attempt matched a successful ledger session. |
| 1 | `refused` | Check `reason` for an invalid command, launcher failure, policy refusal or inconsistent evidence. Preserve the original run for diagnosis. |
| 2 | `incomplete` | No acceptance, missing files or unavailable ledger evidence. Check the run directory, CLI and selected home. A cancelled or interrupted run cannot pass on its own. |

The result includes `node` for the inspecting process, `starter`, `workflow`, `workflowDigest`, `runId`, `runDir`, `executor`, `live`, capability `bindings`, input SHA-256 digests in `inputs`, and `attempts` with read and output digests and available session references. Fields accumulate as verification proceeds. `accepted` identifies the artifact, producer attempt and SHA-256. `review` names the deciding attempt, familiar and reviewed attempt. `exports` maps workflow output names to SHA-256 digests. Input copies and the receipt are checked separately against the journal.

For live runs, `sessions` reports correlated completions. `interruptedSessions` lists each unfinished, failed or abandoned attempt and its matching ledger rows. An empty list of rows means no match was observed. A stale running row for an abandoned attempt does not invalidate a completed replacement. The command does no reconciliation.

Qualified text-only runs expose `preflight` from the journal and receipt. It contains the profile, SHA-256 of the selected recipe, Coven version line including any engine information, and backend version. Each completed attempt records the version and model observed in the native stream as `nativeRuntime`. Inspection checks the preflight digest, qualified pairing, native version and receipt agreement. A live run without recorded runtime facts returns `preflight: null`. Inspection never substitutes versions from the inspecting machine.

This verifies consistency with local evidence. It cannot authenticate a rewritten evidence set, independently confirm provider transcripts, or establish installed product identity, dispatch-time versions or permissions. Keep paths, identifiers and diagnostics private when sharing results.

## Run the repository tests

From the repository root with the report and article starters present, run the following command. The tests generate disposable runs and use a synthetic executor and ledger for live cases.

```sh
node --test 'shared/qualification/tests/*.test.mjs'
```

A read-only SQLite connection can still create shared-memory and write-ahead log files. The inspector stages the database and any WAL in private temporary storage before invoking Coven. It checks file identity, size and modification metadata around the copy. A changing ledger, pending rollback journal or unexpected file type gives an incomplete result. Retry after the store settles. Leave the original database and its sidecars together.

## Recover after an input refusal

Before returning an accepted result, moving staged exports or repairing an interrupted run, resume checks every saved input under `inputs/` against the digest manifest in `run.started`. A missing or unreadable file, a digest mismatch or an incomplete or unexpected set of keys stops recovery without changing the evidence. Editing project inputs has no effect on an existing run.

Preserve the run directory. Restore missing or changed snapshots only from an exact, trusted copy of the original inputs. Never edit journal digests to fit available files. If the manifest is damaged or the originals are unavailable, start a new run. Otherwise retry `node harness.mjs run test-report --resume <run-id> --json` with the original workflow and bindings, then inspect the accepted run again.
