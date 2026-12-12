# Inventory variance across two runtimes

On December 12, 2026, the CLI and the terminal in installed Coven Cave 0.5.24 ran one standalone copy from `2cec36862a17582aa37e5b5ea188598d4875e17b` on macOS 27.2.1 arm64. Both used Node 24.22.0 and Coven CLI 0.5.2 with engine 0.9.4. The operator bound `inventory-reconciliation` to Sage and selected the matching manifest and binding for Claude Code 2.1.345 or Copilot CLI 1.0.119 with GPT-5.6 Sol. Each row used a separate Coven home. [Builder guide](../../AGENTS.md) · [Receipt inspection](portable-command.md)

| Product | Profile | Accepted run | Cancelled run | Resumed run |
|---|---|---|---|---|
| CLI | claude-text | run-20261212140922-98de78 | run-20261212140937-0f59ba | run-20261212140941-cc8d1d |
| CLI | copilot-text | run-20261212141008-8648fb | run-20261212141025-c22aa0 | run-20261212141029-f12d7e |
| Cave | claude-text | run-20261212140930-b790ff | run-20261212140936-6d5304 | run-20261212140937-d5e9e6 |
| Cave | copilot-text | run-20261212140948-b498a5 | run-20261212140958-1952c0 | run-20261212140959-7e5441 |

The input SHA-256 values were `c2a026313346e03da2d5e4fd77fb6460e13272b116c07c6929da399d627448a8` for expected and `13d260bb55a249835d4888c7767c200ff62aac671a6df5e3ae3eea5b2c3b6430` for counted. Independent subtraction gave B = −3, C = +2 and D = +4. A was unchanged and omitted. The scripted export hashed to `58581fe28a63288f07ca97df69888123598c3cc37c50420db89a39a01544db42`. Read-only inspection rejected a changed export. All eight live exports matched their reviewed bytes and receipts with SHA-256 `742e0ea0f8e0fc62845dba387171e4d3824734f4a3c38e3da8b1c359b1fa41fd`. JSON formatting can change that digest.

In every row the unsupported binding and edited manifest failed before a journal or native session appeared. The normal and resumed runs passed read-only inspection. All 16 completed attempts matched successful ledger rows by ID, familiar, workflow, run and attempt. The eight Copilot provider IDs were distinct from the ledger IDs.

SIGINT during reconciliation yielded a cancelled workflow with exit 2 and no exports. At inspection the cancelled Claude sessions reported failed and the Copilot sessions reported running. Killing the disposable workflow group during review and resuming the same run reused `reconcile.a1`, abandoned `review.a1`, completed `review.a2` and recorded exactly one acceptance. All four original reviews still reported running. [Native reconciliation remains open in #7](https://github.com/OpenCoven/coven-harnesses/issues/7#issuecomment-7652789267).

The default installation of Coven 0.5.3 with Claude 2.1.346 or Copilot 1.0.107 refused preview as unqualified. The matrix covers only the listed versions and product surfaces.

## Linux remains unverified for live use

An Ubuntu 24.04 arm64 guest ran the x86-64 Coven 0.5.2 CLI through Rosetta with no Coven engine installed. All 30 standalone file hashes matched. Offline qualification and both runtime previews passed using the demo roster. The first producer in each live run failed and the workflow exited 2. Claude reported that it was logged out. A direct Copilot probe confirmed missing authentication. Repeat with an authenticated Linux operator roster and complete the live gates before claiming support.
