import type { AcceptancePolicy } from "../../../shared/host/types.ts";
import { verifyBalance } from "./verify.ts";

export const policy: AcceptancePolicy = {
  requiresTextOnly: true,
  version: "shipment-v1",
  verify: verifyBalance,
};
