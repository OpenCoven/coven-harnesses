import type { AcceptancePolicy } from "../../../shared/host/types.ts";
import { verifyVariance } from "./verify.ts";

export const policy: AcceptancePolicy = {
  version: "inventory-variance-v1",
  requiresTextOnly: true,
  verify: (inputs, artifact) => verifyVariance(inputs.expected, inputs.counted, artifact),
};
