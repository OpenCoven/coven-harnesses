import type { Workflow } from "../../../shared/host/types.ts";

export default {
  name: "test-report",
  inputs: { results: "results.json" },
  steps: {
    summarize: {
      capability: "test-reporting",
      reads: ["results"],
      produce: "Return only a JSON array with one {id, outcome} for every recorded test, ordered by case ID. Copy each ID and outcome exactly. Include no Markdown, commentary or other fields.",
    },
    verify: {
      capability: "test-reporting",
      reads: ["results", "summarize.output"],
      decide: "Accept a report that lists every recorded case and its exact outcome once. Request a correction otherwise.",
      on: {
        accept: { export: { "report.json": "summarize.output" } },
        requestChanges: {
          returnTo: "summarize", include: ["summarize.output", "verify.findings"],
          then: "verify", maxRevisions: 1, onLimit: "needs-operator",
        },
      },
    },
  },
  limits: { concurrency: 1, deadlineMs: 300000 },
} satisfies Workflow;
