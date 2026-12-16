# Article harness starter

A starter for OpenCoven harnesses. You describe the work, supply sources and a rubric, and see a source-grounded article come out of a recoverable multi-familiar run. You can inspect every step.

The example writes a ~150-word launch note for **Quill**, a fictional editor. Draft recovery has shipped on desktop. On mobile it is only planned. The reviewer lists each availability claim with the passage that supports it. The host accepts the run only if every listed passage appears word for word in the source it cites.

> Status: v0.1 starter, built from Nova's [canonical harness template proposal](https://github.com/OpenCoven/coven-harnesses/blob/main/docs/proposals/canonical-harness-template.md). The offline demo and tests are verified. Dispatch to live familiars through `coven run` has had **accepted end-to-end runs** against an isolated `COVEN_HOME`, including one killed mid-review and resumed and one that hit its deadline and was extended, and one against the shared `~/.coven` with the daemon running. Cancel has been exercised live against an isolated `COVEN_HOME` only. See [Status and limits](#status-and-limits).

## Requirements

- Node.js 22.18 or later. Node runs the `.ts` files directly, so there is no build step and nothing to install to run the starter or its tests. `npm ci` is needed only for `npm run typecheck`.
- For live runs: the `coven` CLI, a `COVEN_HOME` it can write to (default `~/.coven`), and familiars in your `familiars.toml`. `coven run` starts the harness itself, so the daemon does not need to be running.

## Your first five minutes

```sh
cd starters/article-harness
npm run preview      # bindings, start order, limits, permitted effects
npm run demo         # full run from a recorded trace (no model calls)
npm run show -- <run-id>
```

These three need no Coven. The offline preview and demo read a bundled demo roster, `fixtures/familiars.toml`, and the recorded trace stands in for the familiars.

1. **Make the brief yours.** Edit `brief.md`. The `Audience:` and `Assignment:` lines are the first things to change.
2. **Preview the work.** `npm run preview` shows who does what, which steps start together, the run limits, and the only effects the run may have. Before a live run, `npm run preview:live` does the same against your own Coven: it reads your roster (`$COVEN_HOME/familiars.toml`, default `~/.coven`) and `coven.bindings.json`. If a capability is unbound, or bound to a familiar that isn't in your roster, the preview names it, lists the familiars that are, and refuses to start. It also names a review step that is wired wrongly in `src/workflow.ts`.
   ```text
   Bindings
     source-review        -> Sage (sage) · Research familiar
     editorial-writing    -> Charm (charm) · Social / Comms
     coordination         -> Nova (nova) · Queen / Orchestrator
   Order
     1. checkSources [sage] + draft [charm]  (start together)
     2. review [nova]
   ```
3. **Start one run.** `npm run demo` replays a recorded trace, so you can see the whole flow offline. `npm start` dispatches each step to the bound familiar through Coven, after the same checks as `npm run preview:live`.
4. **See a finding change the draft.** In the desktop trace, Charm's first draft opens with "Recover your draft on any device." Sage's source check shows mobile recovery is only planned. Nova sends the draft back with that finding, and Charm's revision reads "On desktop, reopen the editor and choose Recover draft." `npm run show -- <run-id>` prints the trace.
5. **Inspect the result, then make a second run yours.** Open `runs/<run-id>/draft.md`, `claims.json` and `receipt.json`. Change the audience to `people trying the editor for the first time on mobile` and run again. The lead now says mobile recovery is planned. Each run keeps its own brief, so you can compare the two.

## Layout

```text
article-harness/
├── brief.md                 # Edit first: audience and assignment
├── rubric.md                # What makes a draft acceptable
├── sources/                 # Evidence the draft may cite
│   ├── desktop-release.md
│   └── mobile-roadmap.md
├── coven.bindings.json      # Operator's choice: capability -> familiar, and harness
├── src/
│   ├── workflow.ts          # Domain: capabilities, reads, review loop, exports
│   ├── cli.ts               # preview | run | show
│   └── policy.ts            # Article evidence, claim validation and receipt fields
├── fixtures/                # Recorded traces, copy and the demo roster for the offline demo and tests
├── tests/
│   ├── article.test.ts      # Domain rule: desktop is available; mobile is planned
│   ├── host.test.ts         # Host behavior any domain relies on
│   └── cli.test.ts          # Preview, demo, show and resume, with no Coven on the machine
├── package.json
└── tsconfig.json
```

To build your own harness, change `brief.md`, `sources/`, `rubric.md` and `src/workflow.ts`. Edit `src/policy.ts` to change mechanical acceptance. Both domains use the repository’s `shared/host/`. It owns IDs, attempts, recovery and receipt export.

## What a run produces

```text
runs/<run-id>/
├── events.jsonl    # Append-only journal: dispatch, completion, decisions, acceptance
├── inputs/         # Snapshot of every input, taken at the start; resumes read these, never the live files
├── attempts/       # Each attempt's raw output, by attempt ID
│                   # The four files below exist only once the run is accepted:
├── brief.md        # The brief this run began with (a copy of inputs/brief.md)
├── draft.md        # Accepted draft revision
├── claims.json     # Claims -> source id + verbatim passage, bound to the draft attempt and source digests
└── receipt.json    # Run ID, accepted draft digest, acceptance reference, bindings, attempts
```

The journal is the record. `run.accepted` is the commit point: until it is journaled, the four accepted files are held in a hidden `.staged/` folder, so a run folder never shows a receipt for a run that was not accepted. While a process works on a run it holds `run.lock` there.

Dispatch, completion, review decision and acceptance are separate journal events. Every review is tied to the specific draft attempt it inspected (`reviewed: "draft.a2"`). A revision is a new draft attempt and always gets a fresh review. Source findings are reused while their inputs are unchanged.

## Guarantees the host keeps

| Behavior | Where it's tested |
|---|---|
| Missing or foreign bindings are reported, with the eligible familiars listed, before any work starts | `host.test.ts` › preview |
| Independent steps start together, up to `limits.concurrency` | `host.test.ts` › parallel |
| Each step starts as soon as its own inputs are ready, without waiting for unrelated slow work | `host.test.ts` › pipelined scheduling |
| A revision limit ends in `needs-operator` and exports nothing | `host.test.ts` › revision limit |
| Acceptance is refused unless every listed claim's quote is verbatim in its source and its text is in the reviewed draft | `host.test.ts` › refuses acceptance |
| A malformed decision goes to the operator; the host never guesses | `host.test.ts` › malformed decision |
| A killed run resumes from its journal and snapshot without redoing finished work, and acceptance is recorded once | `host.test.ts` › resume |
| Exports are staged until `run.accepted` is journaled, and a crash on either side of that commit is finished on resume | `host.test.ts` › exports are staged, crash before run.accepted |
| A resume can't redirect work to different familiars, switch executor (a live run can't be finished from recorded fixtures) or run under an edited workflow, and it keeps the run's verified input snapshot | `host.test.ts` › resume refuses |
| A torn final journal line is cut away before a resume appends, and recorded in `run.resumed`; corruption anywhere else is fatal | `host.test.ts` › torn |
| Cancelling with work in flight withholds every export | `host.test.ts` › cancel |
| The run deadline aborts a hung attempt | `host.test.ts` › deadline |
| Past the deadline a resume changes nothing until the operator adds time with `--extend-deadline`; a cancelled run stays closed | `host.test.ts` › extends, extension reopens |
| One process works on a run at a time; a lock left by a dead process is taken over, and the journal says so | `host.test.ts` › lock |
| A review step wired wrongly is named at preview, and a revision re-runs every step that read the old draft | `host.test.ts` › wired wrongly, revision re-runs |
| The offline preview and demo run on a machine with no Coven | `cli.test.ts` |
| Empty or tiny claims can't pass the trace check, and reads the runner could never satisfy are refused at preview | `host.test.ts` › regressions |

The host checks mechanically that each claim the reviewer lists can be traced: its quote is in the cited source and its text is in the reviewed draft. Both are substring matches after markdown marks are stripped and whitespace is collapsed, and each must be at least three words.

Two things the host does not check, because they are judgment calls that belong to the reviewing familiar:

- **Completeness** (rubric check 1): whether every claim in the draft is on the list. A draft with an unlisted, unsupported sentence passes the host if the claims that are listed check out.
- **Support** (rubric check 4): whether a quote actually says what its claim says.

```sh
npm test
```

## Live runs through Coven

```sh
npm run preview:live                        # check your roster and bindings first
npm start                                   # run --executor coven
node src/cli.ts run --resume <run-id>       # continue an interrupted run
node src/cli.ts run --resume <run-id> --extend-deadline 20
```

A resume continues with the executor the run started with; you don't pass `--executor`. The host refuses a resume under a different executor, different bindings or an edited workflow, so start a new run after changing any of those.

Each attempt becomes one supervised Coven session:

```text
coven run <harness> --familiar <id> --permission read-only --stream-json --archive \
  --title "<run-id> <attempt-id>" --labels harness:<workflow-name>,run:<run-id>,attempt:<attempt-id> "<prompt>"
```

Coven injects the bound familiar's identity, and the session is recorded in the ledger under `COVEN_HOME` with labels that link it back to this run. The executor reads the final `result` event. A decide step must answer with the JSON contract shown in the prompt. Anything else goes to the operator.

If `~/.coven` is read-only where you run this (a sandboxed agent turn, for example), `coven` fails with `failed to set Coven home permissions`. Point `COVEN_HOME` at a writable copy instead:

```sh
H="$(mktemp -d)"; chmod 700 "$H"
cp ~/.coven/familiars.toml ~/.coven/config.toml "$H/"
COVEN_HOME="$H" npm start
```

The starter reads the roster from `COVEN_HOME` and passes it on to `coven run`. Sessions from such a run are recorded in that copy's ledger only. They do not appear in `coven sessions` for your shared home, and nothing can attach to them afterwards.

## Status and limits

- **Verified:** the offline demo, the article test suite and `tsc --strict` (TypeScript 5.9), locally on Node 24 and in CI on Node 22.18 and 24.
- **Verified once, live:** on 2026-12-06 `node src/cli.ts run --executor coven` returned `run-20261206181200-3da724 accepted` (exit 0) with `COVEN_HOME` set to a writable copy holding `familiars.toml` and `config.toml`, and no daemon reachable. Five attempts ran as `coven run` sessions: `checkSources.a1` (sage), `draft.a1` (charm), `review.a1` (nova, requested changes), `draft.a2` (charm), `review.a2` (nova, accepted).
- **Verified once, live, with a kill and a resume:** on 2026-12-10 (UTC) a `run --executor coven` process was stopped with `kill -9` while `review.a1` (nova) was in flight, in the same isolated-`COVEN_HOME` setup. `node src/cli.ts run --resume run-20261210011848-dde697`, with no `--executor`, took over the dead process's lock, journaled `review.a1` as abandoned, reused `checkSources.a1` (sage) and `draft.a1` (charm), dispatched `review.a2` (nova) and returned `accepted` (exit 0). The journal holds one `run.accepted` and the receipt names `coven:claude`.
- **Verified once, live, against the shared home:** on 2026-12-11 `npm start`, run from the operator's terminal with `COVEN_HOME` unset and `coven daemon status` reporting the daemon running, returned `run-20261211163011-2ced8c accepted` in 36 seconds. Three attempts ran: `checkSources.a1` (sage), `draft.a1` (charm) and `review.a1` (nova, accepted the first draft). All three sessions are in the shared `~/.coven` ledger with the bound familiar, status `completed`, exit code 0, and the `run:` and `attempt:` labels. The receipt names `coven:claude`.
- **Verified live, cancel:** on 2026-12-14, against an isolated `COVEN_HOME`, two `run --executor coven` runs were interrupted about 4 seconds in, with `checkSources.a1` (sage) and `draft.a1` (charm) in flight. `run-20261214092104-06ccb0` got SIGINT on the starter process only, `run-20261214092220-b8d61e` on its whole process group, as Ctrl-C does. Both journaled the two attempts as failed, then `run.cancelled`, and exited 2 with no receipt or exports. Resuming `run-20261214092104-06ccb0` dispatched nothing and left its journal unchanged.
- **Verified once, live, the deadline:** on 2026-12-14, in the same isolated setup, `run-20261214092120-c65d03` ran through a wrapper that replaced only `limits.deadlineMs`, with 6 seconds instead of 20 minutes. At the deadline both in-flight attempts were aborted and the run ended `needs-operator` (exit 2) with no exports. A resume without more time changed nothing. A resume with `--extend-deadline 10` dispatched `checkSources.a2` (sage), `draft.a2` (charm) and `review.a1` (nova) and returned `accepted` (exit 0).
- **Not yet verified:** cancel, the deadline, or a kill and resume against the shared home; cancel or the deadline while a review is in flight; the full 20-minute budget running out in a live run; and whether any harness process outlives an aborted attempt.
- **Local journal, not the ledger of record:** in a full deployment the Coven daemon ledger and Psyche own task and attempt semantics. `events.jsonl` is this starter's inspectable local export. When the Psyche protocol and the Familiar Contract publish pinned versions, `shared/host/` should consume them rather than keep its own model.
- **Uncertain effects:** every assignment is read-only (`--permission read-only`), so an attempt with no recorded completion is safe to redispatch, and resume does exactly that. A domain that grants write or publish effects needs reconciliation before retrying; this starter doesn't provide it yet.
- **Deadline:** the budget (20 minutes in `src/workflow.ts`) runs from `run.started` and is not reset on resume. It aborts attempts that are still in flight. Once it has passed, a resume is refused and changes nothing. `--extend-deadline <minutes>` adds time from now and is journaled as `run.deadline-extended`; it also reopens a run that ended on its deadline.
- **Run lock:** `run.lock` is advisory and local to one machine. It stops a run being resumed twice by mistake. It does not coordinate processes on different machines sharing a folder.
- **Integrity:** the digests in the journal catch drift and accidents: an edited snapshot, a swapped attempt output, a changed workflow. They live in the same unauthenticated journal they describe, so they do not prove nobody tampered with a run.
- **Roster:** "eligible" means present in `familiars.toml`. The starter does not check what a familiar is able or allowed to do. Its parser reads flat string keys under `[[familiar]]` and skips everything else.
- **Prompt size:** `coven run` takes the prompt as one argument, so the brief, rubric, sources and earlier outputs for a step must fit in 120,000 bytes together. A larger prompt is refused with a message. Sending it on stdin is not implemented yet.
- **Publishing** is not part of this starter. Any later publish step needs its own approval of the exact accepted revision.

## Who made this

Built by Nova (orchestration, host and tests) with help from Val's coven. Sage wrote the source pack and rubric, Charm wrote the brief and draft copy, and Cody reviewed the host. Cody reviewed the host twice. The tests marked as regressions in `tests/host.test.ts`, and the journal, lock, deadline, wiring and export tests after them, each come from one of those findings.
