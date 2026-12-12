import type { Workflow } from "../../../shared/host/types.ts";

const rule = "For every SKU in either input, subtract expected quantity from counted quantity. Use zero for a missing SKU. List each nonzero variance exactly once and omit unchanged SKUs.";

export default {
  name: "inventory-variance",
  inputs: { expected: "expected.json", counted: "counted.json" },
  steps: {
    reconcile: {
      capability: "inventory-reconciliation",
      reads: ["expected", "counted"],
      produce: `${rule} Return only a JSON array of objects with exactly two keys, sku (string) and variance (signed integer). Return [] if all quantities agree.`,
    },
    review: {
      capability: "inventory-reconciliation",
      reads: ["expected", "counted", "reconcile.output"],
      decide: `${rule} Accept the proposed JSON array only if every sku and variance is correct. Otherwise request changes and identify the discrepancies.`,
      on: {
        accept: { export: { "variance.json": "reconcile.output" } },
        requestChanges: {
          returnTo: "reconcile", include: ["reconcile.output", "review.findings"],
          then: "review", maxRevisions: 1, onLimit: "needs-operator",
        },
      },
    },
  },
  limits: { concurrency: 1, deadlineMs: 300000 },
} satisfies Workflow;
