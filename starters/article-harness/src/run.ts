import { runWorkflow as run, type RunOptions } from "../../../shared/host/runner.ts";
import { policy } from "./policy.ts";
export { assertRunId, parseJournal, readRunStart } from "../../../shared/host/runner.ts";

export function runWorkflow(options: Omit<RunOptions, "policy">) {
  return run({ ...options, policy });
}
