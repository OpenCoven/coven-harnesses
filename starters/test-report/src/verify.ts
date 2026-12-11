// Both files contain only case IDs and observed outcomes. A strict output shape
// keeps unverified prose or extra summary fields out of the accepted artifact.
function readCases(raw: string, label: string): Map<string, string> {
  let rows: unknown;
  try {
    rows = JSON.parse(raw);
  } catch {
    throw new Error(`${label} must be a JSON array of recorded cases`);
  }
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`${label} needs at least one case`);
  const indexed = new Map<string, string>();
  for (const row of rows) {
    if (!row || Object.keys(row).length !== 2 || typeof row.id !== "string" || !row.id.trim() ||
        (row.outcome !== "passed" && row.outcome !== "failed")) {
      throw new Error(`${label} requires an id and a passed or failed outcome on every row`);
    }
    if (indexed.has(row.id)) throw new Error(`${label} repeats case ${row.id}`);
    indexed.set(row.id, row.outcome);
  }
  return indexed;
}

export function verifyReport(recorded: string, report: string): string[] {
  try {
    const expected = readCases(recorded, "input");
    const actual = readCases(report, "report");
    const problems: string[] = [];
    for (const [id, outcome] of expected) {
      if (!actual.has(id)) problems.push(`missing case ${id}`);
      else if (actual.get(id) !== outcome) problems.push(`case ${id} must be ${outcome}`);
    }
    for (const id of actual.keys()) if (!expected.has(id)) problems.push(`unknown case ${id}`);
    return problems;
  } catch (err) {
    return [(err as Error).message];
  }
}
