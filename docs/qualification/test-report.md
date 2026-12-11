# Test-report qualification on macOS

On December 11, 2026, the Coven CLI and the terminal in the installed Coven Cave 0.5.24 app each launched the same standalone copy of the test-report starter at `5be8c05b57016ea16aaf18c8f94b651bde0a3afb`. Both ran on macOS 27.2.1 arm64 with Node 24.22.0, Coven CLI 0.5.2 and Claude Code 2.1.345. The operator explicitly selected the local `claude-text` manifest and bound `test-reporting` to Sage. The tests used disposable run state and a dedicated Coven ledger.

The input SHA-256 was `e2b29c376bbcbece2bdb432b5c3ff1be687ba1d54cd5af10f308076f8b0521fb`. Each accepted report contained exactly the two expected IDs and their observed outcomes. The artifact hash covers the actual JSON bytes, including formatting. The driver matched each accepted attempt to a completed native ledger session by ID, run label, attempt label and familiar.

| Entry point | Scenario | Run | Native sessions | Report SHA-256 or outcome |
|---|---|---|---|---|
| Coven CLI | unsupported | — | — | refused before journal or dispatch |
| Coven CLI | success | run-20261211184343-4e14d0 | f466e7a4-d661-444c-9b63-63a07fc5a334, beef49fb-9247-46a3-88b3-6670a2852469 | 00b519837c2cdb9e166ce10ef9987d7b679405a338b678e7cbe3bd2cf7bea7b8 |
| Coven CLI | cancel | run-20261211184410-656d97 | ba5c091a-fc97-4dba-822a-bdb030e7a0bc | cancelled without exports |
| Coven CLI | resume | run-20261211184412-9ae292 | 12478584-a1e8-4645-a4cb-a6af31c1d89d, e0c1715b-89da-46bf-bca5-3d9ffc0be1c9, 937b0141-7e5c-4937-a188-c65dda60909d (interrupted) | 7b0c0a3465d7a2b050ad1ef5d59cf92d42133da5ca39fada3cc141a723932ac5 |
| Cave terminal | unsupported | — | — | refused before journal or dispatch |
| Cave terminal | success | run-20261211184354-a2bd17 | 7c0a4957-37e3-4d1e-97bc-472f58ac9fb8, 458e4a8c-6f76-43bc-84bf-59598d086826 | 7b0c0a3465d7a2b050ad1ef5d59cf92d42133da5ca39fada3cc141a723932ac5 |
| Cave terminal | cancel | run-20261211184408-cab417 | 31ffce77-138c-499b-817d-aed370facf2b | cancelled without exports |
| Cave terminal | resume | run-20261211184408-3f373d | 51f13988-5ba0-4668-883e-15ed22ebc909, 07058f80-fa6a-4b6c-8f83-471731e02979, f2cbe223-38c1-47c1-9d96-b080e9c353da (interrupted) | 7b0c0a3465d7a2b050ad1ef5d59cf92d42133da5ca39fada3cc141a723932ac5 |

The refusal case selected the available bundled Claude adapter without the verified text-only recipe. Both entry points returned `read-only-unverified` before creating a run. For cancellation the driver observed a native session running and sent SIGINT to the workflow. Both runs ended cancelled with no receipt or report. For recovery it observed the native reviewer running, killed the disposable process group, and resumed the same ID. Each run reused the completed summary, abandoned the interrupted review, dispatched a fresh review, and recorded one acceptance. The stale native ledger records are tracked in [issue #7](https://github.com/OpenCoven/coven-harnesses/issues/7).

The upstream runtime toolkit validated the manifest and probed the installed binary with `conjure validate` and `conjure test` at [coven-runtimes 017d42d](https://github.com/OpenCoven/coven-runtimes/tree/017d42d25458865a8c7392e9f0d11b7de95ad910). The recipe remains operator-selected. These observations cover the two listed macOS entry points and their shared execution backend.
