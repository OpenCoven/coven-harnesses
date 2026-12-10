// Mechanical acceptance checks the host runs before it will record an
// acceptance. These checks do not judge whether a quote *supports* a claim;
// that judgment belongs to the reviewing familiar (rubric check 4).
import { createHash } from "node:crypto";
import type { Claim, Decision, Workflow } from "./types.ts";

export function sha256(text: string): string {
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
export function workflowDigest(wf: Workflow): string {
  return sha256(canonical(wf));
}

/** Strip simple markdown and collapse whitespace before substring matching. */
export function normalize(text: string): string {
  return text
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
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
  const claims = d.claims ?? [];
  if (
    !Array.isArray(claims) ||
    !claims.every(
      (c) =>
        c &&
        typeof c.text === "string" &&
        typeof c.sourceId === "string" &&
        typeof c.quote === "string",
    )
  ) {
    throw new Error("claims must be an array of { text, sourceId, quote }");
  }
  return { decision: d.decision, findings: d.findings, claims };
}

const MIN_WORDS = 3;

function wordCount(text: string): number {
  const n = normalize(text);
  return n ? n.split(" ").length : 0;
}

/** Returns a list of problems. Empty means the claims are traceable. */
export function checkClaims(
  draft: string,
  claims: Claim[],
  sources: Record<string, string>,
): string[] {
  const problems: string[] = [];
  if (claims.length === 0) problems.push("accepted draft has no claims linked to sources");
  const nd = normalize(draft);
  claims.forEach((c, i) => {
    const label = `claim ${i + 1}`;
    const src = sources[c.sourceId];
    // An empty or tiny string is a substring of everything; it proves nothing.
    if (wordCount(c.text) < MIN_WORDS || wordCount(c.quote) < MIN_WORDS) {
      problems.push(`${label}: text and quote must each be at least ${MIN_WORDS} words`);
      return;
    }
    if (src === undefined) {
      problems.push(`${label}: unknown source "${c.sourceId}"`);
      return;
    }
    if (!normalize(src).includes(normalize(c.quote))) {
      problems.push(`${label}: quote is not verbatim in ${c.sourceId}`);
    }
    if (!nd.includes(normalize(c.text))) {
      problems.push(`${label}: text does not appear in the reviewed draft`);
    }
  });
  return problems;
}
