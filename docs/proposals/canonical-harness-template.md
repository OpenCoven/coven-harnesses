# A canonical OpenCoven harness template

Status: complete as a discussion proposal. Adoption and implementation are open. Owner: Nova. Candidate home for builder examples: OpenCoven/sdk, subject to maintainer review.

## Purpose

Give a builder a short path from a domain brief to a recoverable multi-familiar run. A builder should be able to describe the work, supply tools, define acceptable output, and inspect a first local run. The same behavioral tests should work for a headless harness, a desktop product, or a service using a different language.

## Scope and sources

| Workstream | Repository | Owner | Authority boundary | Dependency | Excluded work |
|---|---|---|---|---|---|
| Task and graph semantics | OpenCoven/psyche | Psyche maintainers | Defines correlation, delegation, attempts, recovery and terminal evidence | Pinned protocol and fixtures | Domain prompts |
| Identity | OpenCoven/familiar-contract and the local Coven instance | Familiar Contract maintainers and operator | Bind declared capabilities to a named, eligible familiar in this instance | Instance binding and explicit grants | Starter-created identities |
| Protected operations | OpenCoven/coven-threads and OpenCoven/coven | Threads maintainers and daemon maintainers | Threads validates protected authority, daemon authenticates and enforces it | Advertised support for the operation | Domain code granting itself authority |
| Execution | OpenCoven/coven and OpenCoven/sdk | Runtime and client maintainers | Supervise sessions and surface native receipts | Confirmed compatible client and daemon | A second scheduler or ledger of record |
| Domain starter | Proposed SDK example | A builder owns their domain workflow | Define inputs, skills, artifacts, review rubric and allowed side effects | Adapters for the capabilities it uses | Changing upstream contracts by editing a template |

Source inspection used local checkouts. These paths establish repository intent or code shape. This proposal did not run a cross-project integration.

- /Users/buns/Documents/GitHub/OpenCoven/psyche/README.md describes canonical ownership and the pre-1.0 foundation.
- /Users/buns/Documents/GitHub/OpenCoven/psyche/profiles/operator-demo/README.md documents reopening verified and uncertain outcomes after a restart, using native Build actions and synthetic browser handlers.
- /Users/buns/Documents/GitHub/OpenCoven/coven-threads/README.md places the protected-authority validator inside the trusted daemon and records outstanding Phase 5 coherence work.
- /Users/buns/Documents/GitHub/OpenCoven/sdk/packages/coven/README.md documents client calls for one familiar mission. Multi-familiar integration requires independent verification.
- /Users/buns/Documents/GitHub/OpenCoven/coven-agents/lib/teams/handoff.ts already defines a bounded evidence-carrying team handoff and explicit failure outcomes. Check compatibility before adopting that representation.
- /Users/buns/.coven/workspaces/familiars/nova/artifacts/2026-09-14-orchestration-comparison-closeout.md records eight paired development cases. The baseline got eight correct, the procedure arm seven. This motivates testing overhead and keeping routine accounting in code. It does not measure single-agent versus swarm performance.

## Design choices

A copyable starter alone gives the quickest first run, but fixes and semantics drift across forks. A full orchestration framework offers a uniform interface at the cost of maintaining a second model of work. I recommend a small starter consuming versioned upstream contracts, with reusable adapters and a portable conformance suite. Ship one example implementation first. Give other languages the same fixture inputs and observable pass conditions.

| Decision | State | Basis | Consequence |
|---|---|---|---|
| Preserve existing identity and authority ownership | locked | User-supplied Familiar Contract and repository ownership | Domain roles resolve against the operator's Coven |
| Define swarm behavior by accountable delegation and integration | provisional | Lets operators inspect who affected which result | Evaluate runs against their actual task graph |
| Use a local content brief as the first example | provisional | Exercises parallel judgment and a join with an inspectable output | Publishing is a separately authorized action |
| Canonical package home and supported version matrix | blocked for adoption | Requires maintainer agreement and observed cross-project compatibility | Prototype and proposal can be evaluated independently |

## Builder experience

The example accepts a brief, audience, and source material. The builder declares a factual-review capability, an editorial capability, a draft artifact, and a rubric that makes every material claim traceable. The operator binds capabilities to eligible local familiars. The starter previews the bindings, dependencies, limits, and requested actions. Missing capabilities produce an actionable reason before work starts. All proposed interfaces here describe a builder experience and are subject to implementation.

The coordinator assigns independent work in parallel when useful and leaves dependent work queued. Each assignment names its owner, allowed inputs and tools, dependency revisions, expected output, and acceptance evidence. A worker can report a conflict, request missing input, or propose a follow-up within the remaining budget. One accountable owner decides whether the resulting artifacts satisfy the brief and records why. A one-familiar run remains a valid way to use the starter.

Shared defaults include bounded concurrency, deadlines and spend limits, scoped context, stable work and attempt IDs, durable cancellation, recorded ownership, artifact revisions, reconciliation after uncertain effects, and distinct evidence for dispatch, acknowledgment, completion, and acceptance. Builders select the tools and limits their domain requires. Permission expansion and identity changes remain operator decisions.

## The builder’s first five minutes

This proposed walkthrough starts with the local runtime and eligible familiars configured. The times are design targets. The starter includes a fictional content brief, two short source notes, and a rubric so the builder can spend the first minute making an editorial decision.

1. **0:00–1:00 · Make the brief yours.** Open the article starter and edit a single line in `brief.md`: “Write a 150-word launch note for people trying the editor for the first time. Tell them how to recover a draft.” One source is a release note confirming recovery on desktop. The other is a roadmap listing mobile recovery as planned. The rubric requires each availability claim to cite a supplied source.
2. **1:00–2:00 · Preview the work.** Select **Preview run**. In Val’s Coven, the preview could show Sage checking availability, Charm drafting the note, and Nova accepting the final revision. It shows which work can begin together, the run budget, and the permitted effects: read the two notes and write a local draft. If a capability is unbound, the preview names it and lets the operator select an eligible familiar.
3. **2:00–3:00 · Start one run.** Select **Run locally**. A single run view shows the brief and its owners. Sage and Charm can start together. Final acceptance waits for the claim check and the draft. The builder can open either work item or leave the run and return by its ID.
4. **3:00–4:00 · See a finding change the draft.** In the example trace, Charm’s opening says “Recover your draft on any device.” Sage links the desktop release note and the mobile roadmap. Nova routes the finding to Charm, who revises the sentence to “On desktop, reopen the editor and choose Recover draft.” The sample release note includes that exact recovery instruction. The builder can follow the finding to the changed sentence.
5. **4:00–5:00 · Inspect the result and make a second run yours.** Open `draft.md`, its claim-to-source links, and Nova’s acceptance of that revision. Change the audience to mobile users and rerun. The expected lead now explains that mobile recovery is planned. The two runs keep their own briefs and results so the builder can compare them.

Onboarding succeeds when a builder can point to the source that changed a sentence and change the next result by editing the brief. Measure elapsed time on a live first run before making a five-minute product claim.

## Proposed starter file tree

This is the proposed TypeScript article example. The layout is a design sketch. The root brief is the first edit. The workflow and rubric are the main extension points for a new domain.

```text
article-harness/
├── README.md                   # Preview, run, and inspect the example
├── brief.md                    # Edit first: audience and assignment
├── sources/
│   ├── desktop-release.md      # Shipped behavior and recovery steps
│   └── mobile-roadmap.md       # Planned behavior
├── rubric.md                   # What makes a draft acceptable
├── src/
│   └── workflow.ts             # Capabilities, dependencies, review, and outputs
├── tests/
│   └── article.test.ts         # Desktop is available; mobile is planned
├── package.json                # Starter commands and shared dependencies
├── pnpm-lock.yaml
└── .gitignore                  # Excludes generated runs
```

The workflow requests source review, drafting, and coordination capabilities. Preview resolves those against eligible familiars in the operator’s Coven. Shared dependencies handle IDs, receipts, recovery, and authority checks. The article test exercises the example’s domain rule. The portable conformance suite is maintained upstream.

After a run, the proposed starter exports a local, inspectable result under its run ID. The runtime owns the authoritative execution record. Each export includes the input brief as it stood when that run began.

```text
runs/<run-id>/
├── brief.md                    # Input snapshot for this run
├── draft.md                    # Final article revision
├── claims.json                 # Claims linked to source passages and revisions
└── receipt.json                # Run ID, accepted draft digest, and acceptance reference
```

## Proposed workflow.ts

The standalone sketch is saved beside this proposal as `2026-11-29-article-workflow.ts`. The fields illustrate a candidate starter interface. Each step becomes ready when its inputs exist. The host resolves capabilities to eligible familiars, versions outputs by attempt, and binds each review to the draft revision it inspected. A revision creates a new draft attempt and requires a fresh review. Source findings can be reused while their inputs are unchanged. On acceptance the host snapshots the brief, validates the structured claim links against that draft and the source revisions, exports the two named outputs, and records the acceptance reference in `receipt.json`. The illustrative two-revision limit ends in operator review if findings remain unresolved.

```ts
// Proposed starter format. The host binds capabilities to local familiars.
export default {
  inputs: {
    brief: "brief.md",
    sources: ["sources/desktop-release.md", "sources/mobile-roadmap.md"],
    rubric: "rubric.md",
  },

  steps: {
    checkSources: {
      capability: "source-review",
      reads: ["brief", "sources"],
      produce: "Record what shipped and what is planned. Cite each passage.",
    },
    draft: {
      capability: "editorial-writing",
      reads: ["brief", "sources", "rubric"],
      produce: "Write the launch note for the audience in the brief.",
    },
    review: {
      capability: "coordination",
      reads: ["brief", "rubric", "checkSources.output", "draft.output"],
      decide: "Check this draft revision against the rubric and cited evidence.",
      on: {
        accept: { export: { "draft.md": "draft.output", "claims.json": "review.claims" } },
        requestChanges: {
          returnTo: "draft",
          include: ["draft.output", "checkSources.output", "review.findings"],
          then: "review",
          maxRevisions: 2,
          onLimit: "needs-operator",
        },
      },
    },
  },
} as const;
```

## Pilot and acceptance

Start with a source-grounded article. One familiar checks the source pack while another develops an outline. The editor integrates both, sends unsupported claims back for revision, and closes against a named draft and rubric. For a software pilot use the same coordination path with patch, review, and test evidence. For a social pilot use a campaign brief, platform variations, and approval over the exact copy and destination. A revised draft needs its own applicable publishing approval.

Run the same small set of briefs with one familiar and with a composed team, using the same input, acceptance rubric, and explicit resource caps. Record accepted outputs, missed claims, elapsed time, cost, and operator interventions. Prefer the simplest workflow that meets the use case's quality and budget. Qualify the starter by killing the coordinator after a worker produces an artifact, duplicating a delivery, cancelling with work in flight, and changing an artifact after approval. On restart the operator must be able to inspect who owns remaining work, accept a result once, withhold downstream effects on cancellation or stale approval, and reconcile an uncertain action before retrying.

Next action proposed for review: select a representative content brief and agree on its acceptance rubric, then exercise the single-familiar and team paths locally. Verify the pinned compatibility set and recovery cases before presenting the starter as canonical.
