import type { AcceptancePolicy, Decision } from "../../../shared/host/types.ts";
import { sha256, workflowDigest } from "../../../shared/host/validate.ts";

/** A claim in the accepted draft, linked to a verbatim source passage. */
export interface Claim {
  text: string;
  sourceId: string;
  quote: string;
}

/** Strip simple markdown and collapse whitespace before substring matching. */
export function normalize(text: string): string {
  return text
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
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

function listedClaims(decision: Decision): Claim[] {
  const claims = decision.claims ?? [];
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
  return claims;
}

function sourceMap(inputs: Record<string, string>) {
  return Object.fromEntries(Object.entries(inputs).filter(([key]) => key.startsWith("source:")).map(([key, body]) => [key.slice(7), body]));
}

export const policy: AcceptancePolicy = {
  version: "article-v1",
  decisionInstructions: 'Include claims as an array of { "text", "sourceId", "quote" }. When accepting, text must appear verbatim in the reviewed draft and quote verbatim in the cited source.',
  validateDecision: listedClaims,
  verify(inputs, artifact, decision) {
    return checkClaims(artifact, listedClaims(decision), sourceMap(inputs));
  },
  evidence(key, inputs, attemptId, decision) {
    if (key !== "claims") throw new Error("unknown article evidence");
    const sources = Object.fromEntries(Object.entries(sourceMap(inputs)).map(([id, body]) => [id, sha256(body)]));
    return JSON.stringify({draftAttempt: attemptId, sources, claims: listedClaims(decision)}, null, 2) + "\n";
  },
  receipt(inputs) {
    return {metadata: {brief: {path: "brief.md", sha256: sha256(inputs.brief)}}, acceptance: {rubricSha256: sha256(inputs.rubric)}};
  },
  legacyDigest(wf) {
    const { groups, decisionExports, inputExports, ...old } = wf;
    const sources = sourceMap({...wf.inputs});
    if (JSON.stringify(groups) !== JSON.stringify({sources: Object.keys(sources).map(id => "source:" + id)}) ||
        JSON.stringify(decisionExports) !== '["claims"]' || JSON.stringify(inputExports) !== '{"brief.md":"brief"}' ||
        Object.keys(wf.inputs).length !== Object.keys(sources).length + 2) return undefined;
    return workflowDigest({...old, inputs: {brief: wf.inputs.brief, rubric: wf.inputs.rubric, sources}});
  }
};
