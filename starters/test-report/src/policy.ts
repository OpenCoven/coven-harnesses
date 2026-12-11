import type { AcceptancePolicy } from "../../../shared/host/types.ts";
import { verifyReport } from "./verify.ts";

export const policy: AcceptancePolicy = {
  version: "test-report-v1",
  verify: (inputs, report) => verifyReport(inputs.results, report),
};
