# Troubleshoot a workflow

Start with the first failed command. Keep its output and the original run directory. Repeating `verify` creates a fresh run, so use [saved-run inspection](commands.md#save-and-inspect-a-run) to investigate an existing receipt.

## Fast triage

| Symptom | Check first | Next action |
| --- | --- | --- |
| Creation fails | Does the destination already exist? | Choose a new path. For a rename, check the literal name at the start of the default export in `src/workflow.ts` |
| Preview cannot bind a step | Compare the requested capability with `coven.bindings.json` | Use the bundled roster offline. For live work, have the operator select an eligible familiar |
| The reviewer accepted but nothing was exported | Find `acceptance.refused` in `events.jsonl` | Compare its problems with the producer bytes in `attempts/` and the run’s input snapshots. Correct the source data or output for a new run |
| A changed input still produces the old answer | Look at `fixtures/recorded.trace.json` | Scripted execution replays the saved answer. [Update the fixture](../starters/inventory-variance/README.md#change-a-result-offline) and test both outcomes |
| Conformance passes but `domain-refusal` is inapplicable | Look for `fixtures/refusal.trace.json` under the selected starter | [Add an approved wrong answer](first-workflow.md#give-the-reviewer-a-wrong-answer) and rerun conformance |
| Qualification says `incomplete` | Read `reason` and confirm the exact directory and original home | Locate the missing evidence. Keep CLI versions in separate homes |
| Qualification reports a digest mismatch | Check the accepted attempt, staged files and exported bytes | Preserve the originals. Restore known original evidence from a trusted backup or start a new run |

## Live preview refuses before a journal exists

For `read-only-unverified`, save the preview JSON. Compare `runtime.observed` and `runtime.action` with the [qualified combinations](../README.md#run-a-named-workflow-live). Check the selected manifest, executable and operator bindings in the terminal you will use. A fresh preflight refusal creates no journal. Repeat preview after correcting the environment. For an interrupted run, restore the original versions and manifest before resuming.

## Resume succeeded but a session looks orphaned

A replacement review can produce a valid receipt even when the daemon misclassifies a separate live process. Record the CLI and daemon versions, the run ID and the observed session states privately. Keep the ledger intact. The [native recovery procedure](qualification/native-recovery.md) uses a disposable control to test ownership independently of the workflow result.

## Read next

- [Command reference](commands.md#interpret-exit-codes) for exit codes and outcomes.
- [Live recovery](qualification/live-recovery.md) for controlled interruption tests that require operator approval.
- [Documentation home](README.md) for the complete guide.
