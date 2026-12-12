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

On macOS arm64, the native npm binary for Coven 0.5.3 and a clean build of [upstream main before the fix](https://github.com/OpenCoven/coven/commit/a4daa5fe1ebcb74ea58895ec2b1b69dd9c744b3d) marked both sessions orphaned. The control was still suspended and later completed. The [first source candidate](https://github.com/OpenCoven/coven/issues/2019#issuecomment-7658577591) at `ae89c35f` passed 25 cycles with 100 distinct ledger IDs. Twelve cycles started the daemon before resume and thirteen started it afterward.

The follow-up at `15f65228` removes the lock file before propagating a nonzero process exit. It passed another 25 cycles on macOS arm64 and 25 on Ubuntu 24.04 arm64. Each platform used Node 24.22.0 and the same regression. The Linux guest also passed offline qualification and read-only inspection for both starters. Claude was logged out and Copilot had no authentication there.

## Authenticated source checks

The `ae89c35f` candidate also ran both standalone workflows through the normal CLI and the installed Cave 0.5.24 terminal on macOS arm64. The shipped profiles refused its source version. Only disposable diagnostic copies admitted the exact source descriptor. The workflow, manifests and acceptance rules stayed unchanged.

| Provider | Report, CLI and Cave | Inventory, CLI and Cave | Native cancellation |
|---|---|---|---|
| Claude Code 2.1.346 | Passed | Passed | Failed at observation |
| Copilot CLI 1.0.125, GPT-5.6 Sol | Passed | Passed | Running at observation, orphaned after startup |

Each combination covered preview, refusal of unsupported bindings and changed manifests, normal completion, cancellation without export, interrupted review and resume, and reconciliation beside a suspended control. Across eight combinations, reinspection verified 24 accepted receipts, 80 native session IDs and 24 separate Copilot IDs. Inventory exports contained exactly B = −3, C = +2 and D = +4. Each killed review became orphaned and each released control completed with exit zero.

## Upgrade and release gate

Finish runs launched by older CLIs before upgrading. A 0.5.3 supervisor sharing a home with the candidate daemon still suffered false orphaning because it never acquired a session lock. Use matching CLI and daemon versions.

[Upstream issue #2019](https://github.com/OpenCoven/coven/issues/2019) tracks native recovery. Keep [harness issue #7](https://github.com/OpenCoven/coven-harnesses/issues/7) open until a published binary containing the fix passes the paired check. Verify the installed binary against the published package, repeat the regression above and run the [live recovery matrix](live-recovery.md) with both starters, both profiles and fresh evidence directories on each available surface. A refused version needs its own qualification before the shipped profiles can accept it.
