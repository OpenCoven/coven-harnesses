# Build a domain workflow

Use Node 22.18 or newer. From this directory run `node harness.mjs create test-report ../my-harness` with a new destination. Change to that directory. Run `node harness.mjs preview test-report --json`, then `node harness.mjs verify test-report`. Both commands work offline. Verification returns the accepted artifact digest and the directory holding the receipt.

Edit the files under `starters/test-report`. Declare capabilities, inputs, steps and exports in `src/workflow.ts`. Put mechanical acceptance rules in `src/verify.ts` and wire them into `src/policy.ts`. Change the sample input, recorded trace and verifier tests together. Run `node --test starters/test-report/tests/*.test.ts` after editing. The operator maps each declared capability to a familiar in `coven.bindings.json`. The bundled roster belongs to the offline example.

Use `node harness.mjs run test-report --json` for a recorded run. Open the reported run directory. Its journal records decisions and refusal reasons, and each file in `attempts/` contains the exact output reviewed. Acceptance binds the exported artifact digest to one specific attempt. Keep scheduling, session correlation, journaling and resume in `shared/host`.

An executable that Coven launches via `coven run <runtime>` uses the runtime manifest and binary probes owned by [coven-runtimes](https://github.com/OpenCoven/coven-runtimes). Start there with `conjure new`, validate the manifest with `conjure validate`, and exercise the executable with `conjure test`.

## Run the report with live familiar dispatch

The report requires a worker that can return text and has no callable tools. The first verified recipe uses Coven CLI 0.5.2 and Claude Code 2.1.345. Select the example adapter explicitly in the operator environment. Its manifest uses Coven's existing runtime schema. This recipe is local to the project and has no registry acceptance status. The operator's existing CLI authentication and familiar roster supply execution and identity.

```sh
export COVEN_HARNESS_ADAPTER_MANIFEST="$PWD/shared/profiles/claude-text.json"
node harness.mjs preview test-report --executor coven --json
node harness.mjs run test-report --executor coven --json
```

Preview checks the installed adapter recipe, availability and versions. When the profile cannot be verified the run exits before creating a journal. Each accepted worker response also requires a native stream initialization with an empty tool list and plan permission. Normal Coven ledger and provider session bookkeeping still run. To qualify another backend, exercise its enforced text-only interface and add its runtime evidence and native stream checks. The article starter retains its original operator-selected dispatch behavior.
