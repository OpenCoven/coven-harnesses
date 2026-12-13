import type { Workflow } from "../../../shared/host/types.ts";

export default {
  name: "shipment",
  inputs: { sent: "expected.json", received: "counted.json" },
  steps: {
    dispatch: { reads: ["sent"], capability: "shipping", produce: "Sum sent units." },
    arrival: { reads: ["received"], capability: "receiving", produce: "Sum received units." },
    balance: {
      capability: "audit", reads: ["dispatch.output", "arrival.output"],
      produce: "Return JSON with sent, received and missing units (sent minus received).",
    },
    review: {
      capability: "audit", reads: ["sent", "received", "balance.output"],
      decide: "Check both totals and signed missing units. Request corrections for any discrepancy.",
      on: {
        accept: { export: { "balance.json": "balance.output" } },
        requestChanges: { returnTo: "balance", then: "review", maxRevisions: 1,
          include: ["balance.output", "review.findings"], onLimit: "needs-operator" },
      },
    },
  },
  limits: { concurrency: 2, deadlineMs: 300000 },
} satisfies Workflow;
