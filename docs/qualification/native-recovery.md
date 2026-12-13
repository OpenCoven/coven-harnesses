# Verify native session recovery

Run this regression from the repository checkout on macOS or Linux. It needs Python 3.9 or newer, Node 22.18 or newer, `ps` and a native Coven executable. Pass the executable itself because the test must suspend the process that owns the ledger row. A package-manager wrapper can leave the real owner running in a different process.

```sh
python3 tests/integration/native-recovery/check.py /absolute/path/to/native/coven --cycles 25
```

Omit `--cycles 25` for a single run. Each cycle uses a private temporary home, a synthetic stream adapter, the report starter and the real CLI, daemon and workflow host. No provider authentication is needed. Keep the output private. It includes temporary process IDs, ledger IDs and artifact digests.

The fixture stops a separate CLI supervisor with its worker waiting for release. It waits for the producer to finish and the first review to start, then kills only the disposable workflow group and confirms the supervisor and worker are gone. Success requires all of the following.

- The original producer is reused. The journal records one abandoned review, one replacement review and one acceptance.
- The dead review becomes `orphaned` on daemon startup without a fabricated exit. A second startup preserves that outcome. Repeated runs alternate starting the daemon before and after resume.
- The live control remains `running` while suspended and becomes `completed` with one exit after release. A successful final status alone would miss the original bug.
- The public `shared/qualify.mjs test-report --run-dir` check verifies the accepted artifact and attempt identities without changing run files or the session listing. Each cycle stops its daemon.

## Observed results

On macOS arm64, Coven 0.5.3 from npm and a clean build of [main before the fix](https://github.com/OpenCoven/coven/commit/a4daa5fe1ebcb74ea58895ec2b1b69dd9c744b3d) marked both sessions orphaned. The control was still suspended and later completed. Check its status during startup as well as after release.

[Coven #2043](https://github.com/OpenCoven/coven/pull/2043) merged at [`cb9e20d1`](https://github.com/OpenCoven/coven/commit/cb9e20d1680d17b6eda5e84bcb4289473c329330). A direct CLI supervisor holds an operating system lock for its ledger ID from before the row appears until it records the outcome. Suspension preserves the lock. Process death releases it. A leftover file alone cannot keep a dead session running.

The merge commit passed 25 cycles each on macOS and Ubuntu 24.04 arm64. On December 13, 2026, a repeat with [harness `5f498aa4`](https://github.com/OpenCoven/coven-harnesses/commit/5f498aa46c729a4bed24e10d95978f16b5192c49) and Node 24.22.0 produced the following results.

| Platform | Coven source | Start before resume | Start after resume | False orphans |
| --- | --- | ---: | ---: | ---: |
| macOS arm64 | [`167243ac`](https://github.com/OpenCoven/coven/commit/167243ac3bb6db8b3446e2b8c228f68a9c8cc822) | 12 | 13 | 0 |
| Ubuntu arm64 | `cb9e20d1` | 12 | 13 | 0 |

All 50 runs orphaned the killed review without inventing an exit, preserved the control through both starts and accepted once. Both Linux starters passed offline qualification and read-only inspection. Claude reported it was logged out and Copilot found no authentication, so the live results below cover macOS only.

## Authenticated source checks

The CLI and installed Cave 0.5.24 terminal ran both standalone workflows on macOS arm64 with Coven built from `167243ac` and engine 0.9.4. The shipped profiles refused this build before dispatch. After native protocol checks, private copies admitted only the exact source version `0.5.3-45-g167243ac` in place of `0.5.3`. The workflows, manifests and acceptance rules stayed unchanged.

| Provider | Report, CLI and Cave | Inventory, CLI and Cave | Native cancellation |
|---|---|---|---|
| Claude Code 2.1.346 | Passed | Passed | Failed at observation |
| Copilot CLI 1.0.125, GPT-5.6 Sol | Passed | Passed | Running at observation, orphaned after startup |

Each combination covered preview, refusal of unsupported bindings and changed manifests, normal completion, cancellation without export, interrupted review and resume, and reconciliation beside a suspended control. Across eight combinations, reinspection verified 24 accepted receipts, 80 native session IDs and 24 separate Copilot IDs. Inventory exports contained exactly B = −3, C = +2 and D = +4. Each killed review became orphaned and each released control completed with exit zero.

## Upgrade and release gate

For each authorized release check, retain the package version and integrity value, the matching platform binary digest and the CLI and daemon versions. Confirm the release includes the upstream fix. Run 25 paired cycles using the command above. Require no exit on the orphaned review, no early exit or ownership loss on the suspended control, one normal control exit, producer reuse, one acceptance and unchanged reinspection. Then repeat the authenticated inventory and report scenarios for Claude and Copilot in the CLI and installed Cave terminal. Record missing surfaces separately.

Finish runs launched by older CLIs before upgrading. A 0.5.3 supervisor sharing a home with the candidate daemon still suffered false orphaning because it never acquired a session lock. Use matching CLI and daemon versions.

[Coven #2019](https://github.com/OpenCoven/coven/issues/2019) is closed. [Harness #7](https://github.com/OpenCoven/coven-harnesses/issues/7#issuecomment-7664399550) remains open for release qualification. Verify the installed binary against the published package, repeat the regression above and run the [live recovery matrix](live-recovery.md) with both starters, both profiles and fresh evidence directories on each available surface. A refused version needs its own qualification before the shipped profiles can accept it.
