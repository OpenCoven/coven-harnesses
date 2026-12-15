# Workflow command reference

Use this page to choose a command by what it reads and writes. Examples assume the [stock-check project](first-workflow.md) and Node.js 22.18 or newer. Run commands from the project root, where `harness.mjs` lives. These commands load local code, so use a trusted project.

## Create a copy

```sh
node harness.mjs create <starter> <new-directory> [--name <workflow>]
```

Use an existing directory name under `starters/` as the starter. The destination must be new. Omit `--name` to keep the original identity. A new name starts with a lowercase letter or digit and may also contain hyphens. You can create another project from a standalone copy using its current name as the starter.

## Choose an offline check

| Command | What it does | Where to look |
| --- | --- | --- |
| `node harness.mjs preview stock-check --json` | Resolves the plan without running steps | Inspect `bindings`, `waves`, `limits` and `effects` |
| `node harness.mjs verify stock-check` | Replays the default trace and compares the artifact with the receipt | Open the temporary `runDir` and compare `sha256` |
| `node shared/qualify.mjs stock-check --json` | Starts a fresh offline verification and inspects the evidence | Look for `offline-pass` |
| `node shared/conformance.mjs stock-check --json` | Exercises the plan, replay, repeated inspection, accepted resume and rejection of a changed copy | Inspect `checks` and the private evidence directory. A refusal trace adds a domain check |

## Save and inspect a run

Use this sequence in a POSIX shell when you want to inspect the same result later. The default scripted run writes under `starters/stock-check/runs/`. Capture the ID straight from the command so two runs close together cannot be confused.

```sh
result=$(node harness.mjs run stock-check --json)
id=$(printf '%s' "$result" | node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).runId')
node harness.mjs show stock-check "$id"
node shared/qualify.mjs stock-check --run-dir "starters/stock-check/runs/$id" --json
```

With `--run-dir`, qualification inspects the saved evidence without dispatching steps. For a live run select the original isolated `COVEN_HOME` and matching CLI. The inspector queries a temporary ledger snapshot. Keep runs private because they contain input snapshots and worker output.

## Resume an interrupted run

For a scripted run, set `id` to the interrupted run ID and use `node harness.mjs run stock-check --resume "$id" --json`. Resume may execute work. Use the original project, inputs, bindings and run location. For a live run, repeat the [original live command](../AGENTS.md#select-a-live-text-only-runtime) with `--resume "$id"` and the original runtime. Preserve the first failure if the environment has changed.

## Interpret exit codes

These codes apply to the two inspection tools below. A completed offline check establishes local consistency. It cannot establish who created the evidence or how a live daemon handled an interruption.

| Exit | `shared/qualify.mjs` | `shared/conformance.mjs` |
| --- | --- | --- |
| 0 | `offline-pass` or `live-verified` | All applicable checks passed |
| 1 | `refused` | A check failed |
| 2 | `incomplete` | Required evidence or execution was unavailable |

## Read next

- [Troubleshooting](troubleshooting.md) for a refused or incomplete run.
- [Standalone qualification](qualification/portable-command.md) for the evidence contract.
- [Documentation home](README.md) for starters and supported platforms.
