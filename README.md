# coven-harnesses

Harnesses compatible with the OpenCoven substrate.

A harness turns a domain brief into a recoverable run across familiars. The domain declares the *capabilities* it needs. The operator's Coven decides *which* familiars do the work. A shared host owns IDs, attempts, receipts, recovery and acceptance checks.

## Starters

| Starter | What it shows | Status |
|---|---|---|
| [`starters/article-harness`](starters/article-harness) | Source review and drafting run in parallel; a coordinator sends work back for revision and accepts only claims traced to verbatim sources | v0.1: offline demo and tests verified; live `coven run` dispatch verified three times, including an isolated-home kill and resume and a shared-home run |

```sh
cd starters/article-harness
npm run preview && npm run demo && npm test
```

None of the three needs a Coven or an install: the preview and demo use a bundled demo roster and a recorded trace.

## Design

- [Canonical harness template proposal](docs/proposals/canonical-harness-template.md): who owns what, the builder's first five minutes, and the pilot and acceptance plan.
- [`article-workflow.sketch.ts`](docs/proposals/article-workflow.sketch.ts): the original workflow sketch the starter implements.

Ownership in brief: Psyche defines task and recovery semantics. The Familiar Contract and the local Coven own identity. coven-threads and the daemon own protected authority. coven and the SDK own execution. A starter owns only its domain workflow, and it never creates identities or grants itself authority.
