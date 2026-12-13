# Build a domain workflow

Start with the artifact and a rule that can disprove it. A starter defines that rule and requests capabilities. The operator binds familiars. The shared host records attempts, verifies the reviewed output and publishes a receipt. The [illustrated walkthrough](docs/architecture/how-a-harness-works.md) travels with each copy. If you already have a standalone project, skip creation and verify it below.

Use Node 22.18 or newer. From the repository root choose a directory under `starters/` and run `node harness.mjs create <starter> <new-directory> [--name <workflow>]`. The destination must be new. The optional name sets both the copied directory under `starters/` and the workflow identity in its receipt. Use lowercase letters, digits and hyphens, starting with a letter or digit. The builder expects the first property of the default export in `src/workflow.ts` to be the literal name of the starter.

## Verify the standalone copy

Change to the new directory. Each standalone project contains a single starter. These commands use its name and work offline.

```sh
workflow=$(basename starters/*)
node harness.mjs preview "$workflow" --json
node harness.mjs verify "$workflow"
node --test "starters/$workflow/tests/*.test.ts"
```

Preview shows the bindings, execution order, limits and effects. Verify runs a recorded trace in a temporary directory and checks the accepted artifact against the receipt digest. Open the reported `runDir` to inspect the files. For a run stored under the starter's `runs/` directory, use `node harness.mjs run "$workflow" --json`. Inspect it with `node harness.mjs show "$workflow" <run-id>`. To resume an interrupted run, use `node harness.mjs run "$workflow" --resume <run-id> --json` with the original workflow, bindings and run directory.

When resuming an accepted run, the host checks the reviewed attempt and the journaled digests of all exports and the receipt, including files already moved out of `.staged/`. If a file is missing from both locations or its bytes disagree, preserve the run for inspection. Restore the original evidence or start a new run. For read-only inspection use the qualifier below.

If the copy includes `shared/qualify.mjs`, run `node shared/qualify.mjs "$workflow" --json` for offline qualification. To inspect a saved run without dispatching work, use `node shared/qualify.mjs "$workflow" --run-dir <runDir> --json`, replacing `<runDir>` with the reported directory. For live evidence, select the same `COVEN_HOME` used for the run. Keep CLI versions in separate homes. Even a direct `coven sessions` query can migrate an older database. Qualification queries a temporary snapshot.

## Check offline conformance

Run these commands from a trusted standalone project. They load local workflow, CLI and policy code. They require neither provider credentials nor an installed Coven.

```sh
workflow=$(basename starters/*)
node shared/conformance.mjs "$workflow"
node shared/conformance.mjs "$workflow" --json
```

The command checks the definition, policy version, inputs, bindings, execution order, limits and effects. It uses the CLI's default recorded trace in a private temporary directory. It inspects the result twice, resumes the accepted run and checks that a changed replica fails inspection. The original accepted run stays under the printed directory. The changed replica is deliberately invalid. Keep the directory private.

To test your own refusal rule, copy the successful trace to `fixtures/refusal.trace.json` inside the starter. Change the final producer answer to a plausible wrong result and retain an approving review. Conformance requires a mechanical refusal with no exported files or receipt. Without this optional trace, the domain refusal check is inapplicable. To test your verifier independently, also assert the specific expected reason in a domain test.

Exit 0 means all applicable checks passed. Exit 1 indicates a failed check. Exit 2 indicates unavailable evidence such as a missing input or a timed-out child. Read `firstFailure` and the last item in `checks` before retrying. This offline result makes no claim about live session recovery.

|Symptom|Next action|
|---|---|
|Definition or preview fails|Check the literal workflow name, reviewer reads, step names, limits and capability keys.|
|An input is unavailable|Restore the named input, bundled roster or binding file.|
|Scripted execution stops|Compare the selected trace with the workflow and current inputs.|
|Resume rejects an approval|Preserve the journal and attempts. Compare the deciding review with the exact producer and inspect the original run read-only.|
|Domain refusal fails|Check that the reviewer approved the incorrect revision and the policy independently rejects it.|

## Customize the domain

Work inside `starters/$workflow/`. To derive another workflow from this copy, run `node harness.mjs create "$workflow" ../new-project --name new-project` from the standalone root, then change into the new project and repeat the commands above.

1. Set input paths, capabilities, producer instructions, review dependencies and accepted export names in `src/workflow.ts`. The reviewer must read the output that it can send back for correction. Match the capability keys in `coven.bindings.json` and the tests. The bundled roster is for offline use.
2. Update the sample files and the matching producer output in the recorded trace under `fixtures/`. A scripted run replays that output verbatim. Keep trace step names in sync with the workflow. If the starter has its own README, follow its fixture example.
3. Define mechanical acceptance checks in the starter's verifier and connect them to `src/policy.ts`. Return an empty list on success or the reasons for refusal. Change the policy version when the rules change. Update the review instructions and tests, including a wrong result with a recorded approval. Run the offline commands again.
4. Inspect `events.jsonl` and the exact outputs in `attempts/`. The receipt binds the exported digest to a reviewed attempt. Keep scheduling, session correlation, journaling and resume in `shared/host`.

## Select a live text-only runtime

For a workflow with `requiresTextOnly`, the operator supplies an authenticated CLI and eligible familiars. Copy the starter's `coven.bindings.json` to a local `operator.bindings.json` in the standalone root. Set each capability to a familiar ID from the operator roster. Set `harness` to the same profile as `backend` below. Use one of these macOS combinations for CLI or installed Cave 0.5.24 terminal runs.

| Coven CLI | claude-text | copilot-text |
| --- | --- | --- |
| 0.5.3 | Claude Code 2.1.346 | GitHub Copilot CLI 1.0.119 or 1.0.125 with GPT-5.6 Sol |
| 0.5.2 | Claude Code 2.1.345 | GitHub Copilot CLI 1.0.119 with GPT-5.6 Sol |

Copilot 1.0.103 and 1.0.107 omitted the native session start. Select a version from the table on the project PATH or use the matching Claude profile. Authenticated Linux runs still need qualification.

```sh
backend=claude-text
export COVEN_HARNESS_ADAPTER_MANIFEST="$PWD/shared/profiles/$backend.json"
node harness.mjs preview "$workflow" --executor coven --bindings operator.bindings.json --json
node harness.mjs run "$workflow" --executor coven --bindings operator.bindings.json --json
```

Preview verifies the installed recipe digest, availability and versions before dispatch. Claude supplies a native initialization record with an empty tool list and plan permission. Copilot disables automatic updates, uses an explicit tool filter and supplies a native model checkpoint with an empty tool list. Its receipt records both the Coven ledger ID and the Copilot session ID. Registry acceptance and new product or version combinations require their own qualification.

For `read-only-unverified`, inspect `runtime.observed` when available and follow `runtime.action`. A fresh refusal writes no journal. The host checks the recipe and versions again before each dispatch. To resume after drift, restore the original CLI, engine, backend and manifest and repeat the live run command with `--resume <run-id>`. Start a new run if the original environment is unavailable or an interrupted legacy run lacks runtime evidence.

Use `node shared/qualify.mjs "$workflow" --run-dir "$runDir" --json` with the reported path and original home. Compare `preflight` (CLI version line including engine, backend version, profile and manifest SHA-256) with each completed attempt’s `nativeRuntime` (version and model). A null preflight means historical runtime details are unavailable.

For an executable launched via `coven run <runtime>`, use the manifests and binary probes owned by [coven-runtimes](https://github.com/OpenCoven/coven-runtimes). Start with `conjure new`, validate with `conjure validate` and exercise the executable with `conjure test`.

## Exercise live recovery on macOS or Linux

This optional test makes real provider calls and interrupts disposable workflows. Use a trusted local state template containing only the intended `config.toml` and `familiars.toml`. Keep backend authentication in the operator environment. Use a new evidence directory outside the project. Run only on a machine where the operator has approved these calls and an isolated daemon.

```sh
node shared/live.mjs "$workflow" --live --profile "$backend" --bindings operator.bindings.json --state "$template" --evidence "$destination" --scenario all
```

Choose `refusal`, `success`, `cancel`, `resume` or `reconcile` to run one scenario. The command creates a fresh private COVEN_HOME under /tmp, copies the two template files and keeps the home for inspection. It writes a private summary.json with commands, observations and run directories, prints JSON to stdout and a short matrix to stderr. Exit 1 means at least one gate failed. Inspect the first failure before retrying in a fresh destination. Select the recorded home and use the read-only qualifier on an existing run for follow-up.

Cancellation sends SIGINT to the workflow. Resume kills its isolated process group during the first review. Reconciliation also suspends a separate control group, vacuums the disposable store, starts and stops a daemon there and releases the control. CLI 0.5.3 can orphan the live control. A verified replacement receipt alone cannot pass this check. Keep private records local and remove only your own disposable state after inspection.
