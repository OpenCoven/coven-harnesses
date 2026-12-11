// Contracts shared by the starter host. Domain code (src/workflow.ts) only
// declares capabilities, reads, instructions and outputs. The host owns IDs,
// attempts, receipts, recovery and authority checks.

/** A step that produces an artifact. */
export interface ProduceStep {
  capability: string;
  /** Input names (keys of `inputs`) or `<step>.output`. */
  reads: readonly string[];
  produce: string;
}

/** A step that decides whether the work satisfies the brief. */
export interface DecideStep {
  capability: string;
  reads: readonly string[];
  decide: string;
  on: {
    accept: { export: Readonly<Record<string, string>> };
    requestChanges: {
      returnTo: string;
      include: readonly string[];
      then: string;
      maxRevisions: number;
      onLimit: "needs-operator";
    };
  };
}

export type Step = ProduceStep | DecideStep;

export interface Workflow {
  name: string;
  inputs: {
    brief: string;
    rubric: string;
    /** Source id -> path. Claims cite these ids. */
    sources: Readonly<Record<string, string>>;
  };
  steps: Readonly<Record<string, Step>>;
  limits: {
    /** Maximum assignments in flight at once. */
    concurrency: number;
    /** Wall-clock deadline for one run, in milliseconds. */
    deadlineMs: number;
  };
}

export function isDecideStep(step: Step): step is DecideStep {
  return "decide" in step;
}

/** A claim in the accepted draft, linked to a verbatim source passage. */
export interface Claim {
  text: string;
  sourceId: string;
  quote: string;
}

/** The structured output every decide step must return. */
export interface Decision {
  decision: "accept" | "requestChanges";
  findings: string[];
  claims: Claim[];
}

/** What the host hands to an executor for one attempt. */
export interface Assignment {
  runId: string;
  /** The workflow's name, e.g. for labelling the session an executor starts. */
  workflow: string;
  workId: string;
  attemptId: string;
  /** 1-based attempt number for this step within the run. */
  attempt: number;
  step: string;
  capability: string;
  familiar: string;
  kind: "produce" | "decide";
  instruction: string;
  /** Name -> content for every read, plus `include` items on a revision. */
  inputs: Record<string, string>;
  /** Allowed effects. Executors must not do anything outside this list. */
  allowedEffects: string[];
}

export interface ExecutionOutput {
  text: string;
  sessionId?: string;
}

export interface Executor {
  readonly name: string;
  execute(assignment: Assignment, signal: AbortSignal): Promise<string | ExecutionOutput>;
}

export type RunStatus =
  | "running"
  | "accepted"
  | "needs-operator"
  | "cancelled"
  | "interrupted";

export interface AttemptRecord {
  attemptId: string;
  step: string;
  familiar: string;
  /** Name -> sha256 of every input this attempt read. */
  read: Record<string, string>;
  outputDigest?: string;
  sessionId?: string;
  status: "dispatched" | "completed" | "failed" | "abandoned";
}

export interface RunResult {
  runId: string;
  runDir: string;
  status: RunStatus;
  reason?: string;
  attempts: AttemptRecord[];
}
