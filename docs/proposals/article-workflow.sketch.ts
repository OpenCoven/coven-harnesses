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
