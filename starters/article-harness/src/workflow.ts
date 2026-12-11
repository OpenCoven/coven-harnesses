// The domain workflow. This file and rubric.md are the extension points for a
// new domain. Capabilities are resolved to familiars in the operator's Coven
// at preview time; this file never names a familiar.
import type { Workflow } from "../../../shared/host/types.ts";

export default {
  name: "article-harness",

  inputs: {
    brief: "brief.md",
    rubric: "rubric.md",
    "source:desktop-release": "sources/desktop-release.md",
    "source:mobile-roadmap": "sources/mobile-roadmap.md",
  },
  groups: { sources: ["source:desktop-release", "source:mobile-roadmap"] },
  decisionExports: ["claims"],
  inputExports: { "brief.md": "brief" },

  steps: {
    checkSources: {
      capability: "source-review",
      reads: ["brief", "sources"],
      produce: "Record what shipped and what is planned. Quote each passage verbatim with its source id.",
    },
    draft: {
      capability: "editorial-writing",
      reads: ["brief", "sources", "rubric"],
      produce:
        "Write the launch note for the audience in the brief. State only what the sources support. Reply with the note only.",
    },
    review: {
      capability: "coordination",
      reads: ["brief", "rubric", "checkSources.output", "draft.output"],
      decide:
        "Check this draft revision against the rubric and the source findings. Accept only if every check passes, and list every claim with its verbatim source passage.",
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

  limits: { concurrency: 2, deadlineMs: 20 * 60 * 1000 },
} satisfies Workflow;
