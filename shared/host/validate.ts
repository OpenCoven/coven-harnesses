import { createHash } from "node:crypto";
import type { Decision } from "./types.ts";

export function sha256(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

/** JSON with object keys sorted, so a digest does not depend on key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Identifies the workflow a run started with: its name, inputs, steps and
 * limits. A resume compares it, so work is never finished under a different
 * definition than the one it began under.
 */
export function workflowDigest(wf: unknown): string {
  return sha256(canonical(wf));
}

export function parseDecision(raw: string): Decision {
  // Accept a bare JSON object or the last fenced ```json block.
  const fenced = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const candidate = fenced.length ? fenced[fenced.length - 1] : raw;
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.trim());
  } catch {
    throw new Error("decision is not valid JSON");
  }
  const d = parsed as Partial<Decision>;
  if (d.decision !== "accept" && d.decision !== "requestChanges") {
    throw new Error(`decision must be "accept" or "requestChanges"`);
  }
  if (!Array.isArray(d.findings) || !d.findings.every((f) => typeof f === "string")) {
    throw new Error("findings must be an array of strings");
  }
  return { ...d, decision: d.decision, findings: d.findings };
}
