import type { AcceptancePolicy } from "../../../shared/host/types.ts";
import { verifyReport } from "./verify.ts";

export const policy: AcceptancePolicy = {
  requiresTextOnly: true,
  version: "test-report-v2",
  verify: (inputs, report) => verifyReport(inputs.results, report),
};
