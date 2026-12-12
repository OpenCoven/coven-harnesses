# Build a domain workflow

Use Node 22.18 or newer. From this directory run `node harness.mjs create test-report ../my-harness` with a new destination. Change to that directory. Run `node harness.mjs preview test-report --json`, then `node harness.mjs verify test-report`. Both commands work offline. Verification returns the accepted artifact digest and the directory holding the receipt.

Edit the files under `starters/test-report`. Declare capabilities, inputs, steps and exports in `src/workflow.ts`. Put mechanical acceptance rules in `src/verify.ts` and wire them into `src/policy.ts`. Change the sample input, recorded trace and verifier tests together. Run `node --test starters/test-report/tests/*.test.ts` after editing. The operator maps each declared capability to a familiar in `coven.bindings.json`. The bundled roster belongs to the offline example.

Use `node harness.mjs run test-report --json` for a recorded run. Open the reported run directory. Its journal records decisions and refusal reasons, and each file in `attempts/` contains the exact output reviewed. Acceptance binds the exported artifact digest to one specific attempt. Keep scheduling, session correlation, journaling and resume in `shared/host`.

An executable that Coven launches via `coven run <runtime>` uses the runtime manifest and binary probes owned by [coven-runtimes](https://github.com/OpenCoven/coven-runtimes). Start there with `conjure new`, validate the manifest with `conjure validate`, and exercise the executable with `conjure test`.

## Run the report with live familiar dispatch

The report requires a text response from a worker with an empty tool inventory. The verified local recipes use Coven CLI 0.5.2 with Claude Code 2.1.345 or GitHub Copilot CLI 1.0.119 running GPT-5.6 Sol. Select a recipe and bind the capability to an existing familiar from the operator roster. From the standalone directory, set `backend` to either `claude-text` or `copilot-text` and run the same commands.

```sh
backend=copilot-text
export COVEN_HARNESS_ADAPTER_MANIFEST="$PWD/shared/profiles/$backend.json"
printf '{"harness":"%s","capabilities":{"test-reporting":"sage"}}\n' "$backend" > operator.bindings.json
node harness.mjs preview test-report --executor coven --bindings operator.bindings.json --json
node harness.mjs run test-report --executor coven --bindings operator.bindings.json --json
```

Preview verifies the installed recipe digest, availability and versions before creating a journal. Claude supplies a native initialization record with an empty tool list and plan permission. Copilot disables automatic updates, uses an explicit tool filter and supplies a native model checkpoint with an empty tool list. Its receipt records both the Coven ledger ID and the Copilot session ID. The local recipes use the coven-runtimes manifest schema. Registry acceptance and new product or version combinations require their own qualification.
