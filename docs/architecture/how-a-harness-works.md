# From a stock count to a verified artifact

The brief is simple. Compare expected stock with a physical count and list each discrepancy once. A missing item counts as zero. The answer is testable even if the reviewer sounds convincing.

Use Node 22.18 or newer. From the repository, run `node harness.mjs create inventory-variance ../stock-check --name stock-check` and change into the new directory. If you already have a named inventory copy, start there. The commands below use the single starter in that copy.

```sh
workflow=$(basename starters/*)
node harness.mjs preview "$workflow" --json
node harness.mjs verify "$workflow"
```

Preview resolves capabilities and shows the order, time limit and effects. Verification replays recorded responses offline in a fresh temporary directory. Save the printed `runDir`. Open `variance.json` there. B falls from 8 to 5 (−3), C rises from 3 to 5 (+2), and D appears at 4 (+4). A stays at 10 so it is absent. In `receipt.json`, compare `accepted.attemptId` with `acceptance.reviewed` and `accepted.sha256` with the digest printed by verify.

## When does an approval become an export?

Use this sequence to locate the first point where an incorrect answer can stop a live run. The [offline executor](../../shared/host/executors.ts) substitutes recorded responses for both worker turns and skips live preflight.

```mermaid
---
config:
  sequence:
    width: 125
    actorMargin: 55
    diagramMarginX: 14
    messageMargin: 28
    mirrorActors: false
---
sequenceDiagram
    participant H as Host
    participant C as Coven
    Note over H,C: Resolve bindings
    H->>C: Recipe and versions?
    C-->>H: Preflight
    alt Unsupported
        Note over H,C: Refuse before journal
    else Qualified
        Note over H,C: run.started
        H->>C: reconcile.a1
        C-->>H: Bytes + session ID
        Note over H,C: Check native evidence
        H->>C: review.a1 reads bytes
        C-->>H: Decision + session ID
        Note over H,C: Check native evidence
        alt requestChanges
            Note over H,C: Revise once and review again
        else accept
            Note over H,C: policy.verify checks the bytes
            alt Wrong
                Note over H,C: acceptance.refused
            else Valid
                Note over H,C: review.decided → stage files
                Note over H,C: run.accepted → promote files
            end
        end
    end
```

Preview stops after preflight. A live run repeats the checks before each launch. The [runner](../../shared/host/runner.ts) journals `attempt.dispatched` and `attempt.completed` for each successful turn. Look for the session ID on the completion. Coven labels the session with workflow, run and attempt. Later inspection matches those labels and the familiar against the ledger. The inventory reviewer can request one revision. Another request requires operator intervention.

Read `attempts/review.a1.out` alongside `events.jsonl`. A reviewer can answer `accept` while the domain verifier finds a wrong sign. That path records `acceptance.refused` and `run.needs-operator` without an accepted artifact or receipt.

## Derive a stricter report

Keep the first project intact. From its root, create a report that ignores discrepancies smaller than two units.

```sh
node harness.mjs create "$workflow" ../large-gaps --name large-gaps
cd ../large-gaps
```

Make these edits under `starters/large-gaps/`.

1. In `src/workflow.ts`, change the rule shared by producer and reviewer to include only differences with an absolute value of at least two. Return an empty array if none qualify.
2. In `src/verify.ts`, replace the zero check with `Math.abs(variance) < 2` and update the omission message. Give `src/policy.ts` a new version such as `large-gaps-v1`. Keep the capability and operator bindings unchanged.
3. In `counted.json`, change A to 11 and C to 2. The differences +1 and −1 now disappear. Remove C from the producer output in `fixtures/recorded.trace.json`. Keep B at −3 and D at +4 and keep the recorded approval.
4. In `tests/verify.test.ts`, test both signs at one and two units. In `tests/run.test.ts`, feed the host the old all-differences answer including A and C. Assert that the recorded approval survives in the attempt file but neither export nor receipt exists.

```sh
node --test starters/large-gaps/tests/*.test.ts
node harness.mjs verify large-gaps
node shared/qualify.mjs large-gaps --json
node shared/conformance.mjs large-gaps --json
```

The correct export contains only B and D. Changing the recorded output alone cannot implement the rule. The policy must independently reject a plausible answer that includes the two small discrepancies.

## What survives interruption?

Use these lanes to separate [host recovery](../../shared/host/runner.ts) from native process status. They follow an interruption during the first review after the producer has completed.

```mermaid
---
config:
  flowchart:
    subGraphTitleMargin: {top: 4, bottom: 12}
    padding: 8
    nodeSpacing: 22
    rankSpacing: 32
    wrappingWidth: 140
---
flowchart LR
    subgraph host["Host · journal"]
        direction TB
        work["Review in flight"] -->|SIGINT| cancel["No export"]
        work -->|Killed| saved["Producer saved"]
        saved -->|Drift| drift["Stop and restore"]
        saved -->|Match| resume
        drift --> resume["Resume"]
        resume --> abandon["Abandon review.a1"]
        abandon --> reuse["Reuse reconcile.a1"]
        reuse --> next["Run review.a2"]
        next -->|Valid| commit["One run.accepted"]
    end
    subgraph native["Coven · session ledger"]
        direction TB
        boot["Daemon startup"] --> dead["Dead review"]
        boot --> control["Live control"]
        dead --> orphan["Orphaned"]
        control -->|0.5.3| lost["False orphan"]
        control -->|Merged source| held["Running"]
        orphan --> restart["Restart preserves both"]
        held --> restart
        restart --> release["Release control"]
        release --> done["One normal exit"]
    end
```

A replacement receipt proves host recovery. It cannot establish that the daemon kept a suspended process alive in the ledger. The [paired regression](https://github.com/OpenCoven/coven-harnesses/blob/main/docs/qualification/native-recovery.md) checks both startup orders. Version 0.5.3 falsely orphaned the control even though it later completed. The [merged CLI](https://github.com/OpenCoven/coven/pull/2043) holds a lock for each direct session. A suspended supervisor keeps its lock through daemon startup. Check [the release gate](https://github.com/OpenCoven/coven-harnesses/issues/7) before relying on a published version.

Resume by repeating the original `run` command with `--resume <run-id>`, the same runs directory, bindings and runtime. Restore the original CLI, backend, engine and manifest if the runtime changed. SIGINT cancels without an accepted artifact or receipt. The [operator guide](../../AGENTS.md) explains live setup and cancellation. Use separate homes per CLI version and finish older runs before upgrading.

## Can another reader verify the result?

Use this view to diagnose a saved run without assigning more work. Return to the original standalone project and set `runDir` to the path saved during verification.

```sh
workflow=$(basename starters/*)
node shared/qualify.mjs "$workflow" --run-dir "$runDir" --json
```

```mermaid
---
config:
  flowchart:
    subGraphTitleMargin: {top: 4, bottom: 12}
    padding: 8
    nodeSpacing: 22
    rankSpacing: 32
    wrappingWidth: 140
---
flowchart TB
    subgraph run["Run evidence"]
        inputs["Input snapshots + attempts"] --> policy["Replay policy"]
        policy --> artifact["Hash export bytes"]
        artifact --> compare["Match journal and receipt"]
        compare --> versions["Live only · check native model + version"]
        versions --> legacy["Legacy preflight may be null"]
    end
    subgraph live["Live sessions"]
        db["SQLite + WAL"] --> copy["Private snapshot"]
        copy --> ledger["Look up Coven sessionId"]
        ledger --> labels["Match labels and exits"]
        labels --> ids["Copilot ID stays separate"]
    end
    legacy --> inspect{"shared/qualify.mjs"}
    ids --> inspect
    inspect --> ok["0 · offline-pass or live-verified"]
    inspect --> bad["1 · refused"]
    inspect --> pending["2 · incomplete"]
```

For live runs, select the original `COVEN_HOME`. The [ledger reader](../../shared/qualification/ledger.mjs) stages the database and any WAL together. Only `sessionId` identifies the Coven row. Copilot’s separate `backendSessionId` must agree across journal and receipt. A legacy live run can have `preflight: null`. Its historical versions remain unknown. Missing required native facts in a newly qualified completion are a contradiction.

The [inspector](../../shared/qualification/inspect.mjs) checks local consistency. A missing ledger can be supplied later. A changed artifact must be investigated. Preserve the original evidence in both cases. Establishing provenance against a fully rewritten record requires an independent trusted source such as a separately retained digest or provider record.
