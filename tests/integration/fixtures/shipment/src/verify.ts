import { isDeepStrictEqual } from "node:util";

function total(raw: string) {
  const rows = JSON.parse(raw);
  if (!Array.isArray(rows)) throw Error("Expected parcel list");
  let sum = 0;
  for (const row of rows) {
    if (!row?.parcel || !Number.isSafeInteger(row.units) || row.units < 0) throw Error("Invalid parcel");
    sum += row.units;
    if (!Number.isSafeInteger(sum)) throw Error("Total too large");
  }
  return sum;
}

export function verifyBalance(inputs: Record<string, string>, artifact: string) {
  try {
    const sent = total(inputs.sent);
    const received = total(inputs.received);
    return isDeepStrictEqual(JSON.parse(artifact), { sent, received, missing: sent - received })
      ? [] : ["Incorrect shipment totals"];
  } catch (error) {
    return [String(error)];
  }
}
