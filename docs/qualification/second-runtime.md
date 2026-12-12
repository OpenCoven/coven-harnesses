# One report workflow on two runtimes

On December 12, 2026, both the CLI and the terminal in installed Coven Cave 0.5.24 ran one standalone copy on macOS 27.2.1 arm64 with Node 24.22.0 and Coven CLI 0.5.2 (engine 0.9.4). The operator selected either Claude Code 2.1.345 or GitHub Copilot CLI 1.0.119 running OpenAI GPT-5.6 Sol. Both used Sage for `test-reporting`. The workflow, verifier and input remained identical across all four combinations. [Operator commands](../../AGENTS.md)

Each successful or resumed report contained exactly `resume-completed-attempt: passed` and `render-mobile-summary: failed`. The input SHA-256 was `e2b29c376bbcbece2bdb432b5c3ff1be687ba1d54cd5af10f308076f8b0521fb`. Each receipt matched the exported bytes. Each completed attempt had a completed native ledger record with its familiar, run and attempt labels. JSON formatting can change the artifact digest across runs.

| Product and runtime | Scenario | Run | Coven ledger IDs (summary, review or interrupted session) | Report SHA-256 or result |
|---|---|---|---|---|
| CAVE / claude | success | run-20261212064914-dfa6b7 | 618aec26-730c-4203-a2b8-4c9788d9b85e, 4910c398-6abd-4b86-850b-5f60bc524390 | 00b519837c2cdb9e166ce10ef9987d7b679405a338b678e7cbe3bd2cf7bea7b8 |
| CAVE / claude | cancel | run-20261212064928-05bd51 | 70cecd9c-88ec-4c37-86cc-757ac2ac5cd0 | cancelled without exports |
| CAVE / claude | resume | run-20261212064929-cbef4a | 5fb28723-52b2-4239-bea0-d59d815d674d, 08ae1b3b-c316-49fc-8911-f5b6641c9abe, 5d619937-e3bd-4c73-8eb2-f16ab2247572 (interrupted) | 00b519837c2cdb9e166ce10ef9987d7b679405a338b678e7cbe3bd2cf7bea7b8 |
| CAVE / copilot | success | run-20261212064859-e2ee6a | 9d3f8c8d-5380-49ac-8903-91e678753c54, 87549014-050e-486a-8ed9-b5f1968a2244 | 7b0c0a3465d7a2b050ad1ef5d59cf92d42133da5ca39fada3cc141a723932ac5 |
| CAVE / copilot | cancel | run-20261212064905-dae0cd | 07af153c-7261-4484-bf68-b776d5bc66c2 | cancelled without exports |
| CAVE / copilot | resume | run-20261212064905-708a70 | a10d9679-5ca1-4ba9-b6d5-3bf0454c3a99, 8fff8117-49a7-4423-8fac-957d2adf40b0, e7207c57-401b-4f7e-9e10-9243384053cd (interrupted) | 7b0c0a3465d7a2b050ad1ef5d59cf92d42133da5ca39fada3cc141a723932ac5 |
| CLI / claude | success | run-20261212064903-e94447 | df6c6bb3-d06e-4319-beac-6d9065538d92, 717cd392-f188-4c5f-ab21-02f0f19de636 | 7b0c0a3465d7a2b050ad1ef5d59cf92d42133da5ca39fada3cc141a723932ac5 |
| CLI / claude | cancel | run-20261212064921-950696 | 55252fa3-ec13-495f-8f63-61a275091b19 | cancelled without exports |
| CLI / claude | resume | run-20261212064922-7b81ae | 5cba38a4-424e-4d39-9fd7-bff3a7f0403e, 0b5b68e9-4b2b-4f6c-81a7-ec255a5b421c, e001a8ec-6932-4954-a564-6b860ea1eb85 (interrupted) | 7b0c0a3465d7a2b050ad1ef5d59cf92d42133da5ca39fada3cc141a723932ac5 |
| CLI / copilot | success | run-20261212064847-c6079e | a6df7625-c8ca-496e-a310-720a7ad02f5f, 9bf97df5-956a-4da0-8d47-0d5e5262ad9d | 7b0c0a3465d7a2b050ad1ef5d59cf92d42133da5ca39fada3cc141a723932ac5 |
| CLI / copilot | cancel | run-20261212064856-308d8b | ff87bfa5-3cc9-42c2-8675-9731c2221baf | cancelled without exports |
| CLI / copilot | resume | run-20261212064856-0bc83e | 8bb69608-a24c-497e-b2ec-d8088d8080bd, 0d790daf-467a-4800-9599-ee5d5a47636d, 8967aaf8-49ac-4df0-b5a9-24e2019521c4 (interrupted) | 7b0c0a3465d7a2b050ad1ef5d59cf92d42133da5ca39fada3cc141a723932ac5 |

For every combination, preview identified the selected runtime. The default unrestricted adapter and an edited copy of the selected manifest both returned `read-only-unverified` (exit 1) before journal creation or a new ledger session. A normal run exited 0. SIGINT during the native summary produced a cancelled workflow (exit 2) with no receipt or report. On inspection the cancelled Claude session was failed and the cancelled Copilot session was still running in the ledger. Killing the supervisor process group during the first review and resuming the same run reused the summary, abandoned the first review, dispatched a replacement and journaled one acceptance. Native reconciliation remains open. [Controlled reproduction in issue #7](https://github.com/OpenCoven/coven-harnesses/issues/7#issuecomment-7646683706)

The initial Codex 0.177.0 read-only probe returned a native session reference but its transcript recorded an execution tool call. Copilot's empty `--available-tools` option alone also left tools available. The qualified Copilot recipe includes and excludes the same named tool, disables built-in MCPs, and pins the bundled binary and model. Acceptance requires a native model checkpoint with an empty callable tool list, an unambiguous final answer and successful terminal evidence. Copilot's native session ID differs from Coven's ledger ID. Both are retained on completed attempts. A downloaded Copilot 1.0.125 initially displaced the bundled version and failed qualification. The final manifest and version probe both select the bundled version via `--no-auto-update`.

The live evidence covers these macOS installations. Other products, operating systems, versions and backend models require the same live gates before extending the support claim.
