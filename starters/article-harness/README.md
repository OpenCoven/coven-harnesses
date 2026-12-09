# Article harness starter

A starter for OpenCoven harnesses. You describe the work, supply sources and a rubric, and see a source-grounded article come out of a recoverable multi-familiar run. You can inspect every step.

The example writes a ~150-word launch note for **Quill**, a fictional editor. Draft recovery has shipped on desktop. On mobile it is only planned. The run is accepted only if every availability claim cites a passage that appears word for word in a supplied source.

> Status: v0.1 starter, built from Nova's [canonical harness template proposal](../../docs/proposals/canonical-harness-template.md). The offline demo and tests are verified. Dispatch to live familiars through `coven run` has had **one accepted end-to-end run**, made against an isolated `COVEN_HOME`. See [Status and limits](#status-and-limits).

## Requirements

- Node.js 22.18 or later. Node runs the `.ts` files directly, so there is no build step and nothing to install.
- For live runs: the `coven` CLI, a `COVEN_HOME` it can write to (default `~/.coven`), and familiars in your `familiars.toml`. `coven run` starts the harness itself, so the daemon does not need to be running.

## Your first five minutes

```sh
cd starters/article-harness
npm run preview      # bindings, start order, limits, permitted effects
npm run demo         # full run from a recorded trace (no model calls)
npm run show -- <run-id>
```

1. **Make the brief yours.** Edit `brief.md`. The `Audience:` and `Assignment:` lines are the first things to change.
2. **Preview the work.** `npm run preview` reads your Coven roster (`$COVEN_HOME/familiars.toml`, default `~/.coven`) and `coven.bindings.json`. It shows who does what, which steps start together, the run limits, and the only effects the run may have. If a capability is unbound, or bound to a familiar that isn't in your Coven, the preview names it, lists the eligible familiars, and refuses to start.
   ```text
   Bindings
     source-review        -> Sage (sage) · Research familiar
     editorial-writing    -> Charm (charm) · Social / Comms
     coordination         -> Nova (nova) · Queen / Orchestrator
   Order
     1. checkSources [sage] + draft [charm]  (start together)
     2. review [nova]
   ```
3. **Start one run.** `npm run demo` replays a recorded trace, so you can see the whole flow offline. `npm start` dispatches each step to the bound familiar through Coven.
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
│   └── host/                # Shared host: binding, scheduling, journal, validation, executors
├── fixtures/                # Recorded traces and copy for the offline demo and tests
├── tests/
│   ├── article.test.ts      # Domain rule: desktop is available; mobile is planned
│   └── host.test.ts         # Host behavior any domain relies on
├── package.json
└── tsconfig.json
```

To build your own harness, change `brief.md`, `sources/`, `rubric.md` and `src/workflow.ts`. Leave `src/host/` alone. That's where IDs, attempts, recovery and the acceptance checks live, and the plan is for it to become a shared upstream package.

## What a run produces

```text
runs/<run-id>/
├── brief.md        # The brief as it stood when this run began
├── draft.md        # Accepted draft revision (only on acceptance)
├── claims.json     # Claims -> source id + verbatim passage, bound to the draft attempt and source digests
├── receipt.json    # Run ID, accepted draft digest, acceptance reference, bindings, attempts
├── events.jsonl    # Append-only journal: dispatch, completion, decisions, acceptance
├── inputs/         # Snapshot of every input; resumes read these, never the live files
└── attempts/       # Each attempt's raw output, by attempt ID
```

Dispatch, completion, review decision and acceptance are separate journal events. Every review is tied to the specific draft attempt it inspected (`reviewed: "draft.a2"`). A revision is a new draft attempt and always gets a fresh review. Source findings are reused while their inputs are unchanged.

## Guarantees the host keeps

| Behavior | Where it's tested |
|---|---|
| Missing or foreign bindings are reported, with the eligible familiars listed, before any work starts | `host.test.ts` › preview |
| Independent steps start together, up to `limits.concurrency` | `host.test.ts` › parallel |
| Each step starts as soon as its own inputs are ready, without waiting for unrelated slow work | `host.test.ts` › pipelined scheduling |
| A revision limit ends in `needs-operator` and exports nothing | `host.test.ts` › revision limit |
| Acceptance is refused unless every quote is verbatim in its source and every claim's text is in the reviewed draft | `host.test.ts` › refuses acceptance |
| A malformed decision goes to the operator; the host never guesses | `host.test.ts` › malformed decision |
| A killed run resumes from its journal and snapshot without redoing finished work, and acceptance is recorded once | `host.test.ts` › resume |
| A crash between the accept decision and `run.accepted` is finished on resume; a stale receipt on disk is never the record | `host.test.ts` › crash before run.accepted |
| A resume can't redirect work to different familiars, and it keeps the run's original time budget and verified input snapshot | `host.test.ts` › bindings changed |
| A torn final journal line is tolerated; corruption anywhere else is fatal | `host.test.ts` › torn line |
| Cancelling with work in flight withholds every export | `host.test.ts` › cancel |
| The run deadline aborts a hung attempt | `host.test.ts` › deadline |
| Empty or tiny claims can't pass the trace check, and reads the runner could never satisfy are refused at preview | `host.test.ts` › regressions |

The host checks mechanically that each claim can be traced to a source. Whether a quote actually *supports* its claim (rubric check 4) is a judgment call, and it belongs to the reviewing familiar.

```sh
npm test
```

## Live runs through Coven

```sh
npm start                                   # run --executor coven
node src/cli.ts run --executor coven --resume <run-id>
```

Each attempt becomes one supervised Coven session:

```text
coven run <harness> --familiar <id> --permission read-only --stream-json --archive \
  --title "<run-id> <attempt-id>" --labels harness:article,run:<run-id>,attempt:<attempt-id> "<prompt>"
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

- **Verified:** the offline demo, 18 tests and `tsc --strict` (TypeScript 5.9), all on Node 24.18.
- **Verified once, live:** on 2026-12-06 `node src/cli.ts run --executor coven` returned `run-20261206181200-3da724 accepted` (exit 0) with `COVEN_HOME` set to a writable copy holding `familiars.toml` and `config.toml`, and no daemon reachable. Five attempts ran as `coven run` sessions: `checkSources.a1` (sage), `draft.a1` (charm), `review.a1` (nova, requested changes), `draft.a2` (charm), `review.a2` (nova, accepted).
- **Not yet verified:** a live run against the shared `~/.coven` with the daemon running, and cancel, deadline or resume during a live run. Those paths are covered by the scripted executor only.
- **Local journal, not the ledger of record:** in a full deployment the Coven daemon ledger and Psyche own task and attempt semantics. `events.jsonl` is this starter's inspectable local export. When the Psyche protocol and the Familiar Contract publish pinned versions, `src/host/` should consume them rather than keep its own model.
- **Uncertain effects:** every assignment is read-only (`--permission read-only`), so an attempt with no recorded completion is safe to redispatch, and resume does exactly that. A domain that grants write or publish effects needs reconciliation before retrying; this starter doesn't provide it yet.
- **Deadline:** the budget runs from `run.started` and is not reset on resume. It aborts attempts that are still in flight.
- **Publishing** is not part of this starter. Any later publish step needs its own approval of the exact accepted revision.

## Who made this

Built by Nova (orchestration, host and tests) with help from Val's coven. Sage wrote the source pack and rubric, Charm wrote the brief and draft copy, and Cody reviewed the host. Each of the six regression tests above comes from a finding in Cody's review.
