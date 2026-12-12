function readRows(raw: string, source: "expected" | "counted" | "report"): Map<string, number> {
  const field = source === "report" ? "variance" : "quantity";
  let rows: unknown;
  try {
    rows = JSON.parse(raw);
  } catch {
    throw new Error(`${source} must be valid JSON`);
  }
  if (!Array.isArray(rows)) throw new Error(`${source} must be an array`);

  const values = new Map<string, number>();
  for (const row of rows) {
    if (!row || typeof row.sku !== "string" || !row.sku.trim() || Object.keys(row).length !== 2) {
      throw new Error(`${source} rows must contain only a nonblank sku and ${field}`);
    }
    if (values.has(row.sku)) throw new Error(`${source} repeats SKU ${row.sku}`);
    const value = row[field];
    if (!Number.isSafeInteger(value) || (field === "quantity" && value < 0)) {
      throw new Error(`${source} has invalid ${field} for SKU ${row.sku}`);
    }
    values.set(row.sku, value);
  }
  return values;
}

export function verifyVariance(expected: string, counted: string, artifact: string): string[] {
  try {
    const stock = readRows(expected, "expected");
    const counts = readRows(counted, "counted");
    const report = readRows(artifact, "report");
    const problems: string[] = [];
    const skus = new Set([...stock.keys(), ...counts.keys()]);
    for (const sku of skus) {
      const variance = (counts.get(sku) ?? 0) - (stock.get(sku) ?? 0);
      if (variance === 0) {
        if (report.has(sku)) problems.push(`omit unchanged SKU ${sku}`);
      } else if (report.get(sku) !== variance) {
        problems.push(`SKU ${sku} must have variance ${variance}`);
      }
    }
    for (const sku of report.keys()) {
      if (!skus.has(sku)) problems.push(`unknown SKU ${sku}`);
    }
    return problems;
  } catch (error) {
    return [(error as Error).message];
  }
}
