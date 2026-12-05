/** Use 100 property cases normally and FC_NUM_RUNS=5000 for the deep fuzz run. */
export function propertyRuns(): number {
  const raw = process.env["FC_NUM_RUNS"];
  const n = raw === undefined ? Number.NaN : Number(raw);
  return Number.isInteger(n) && n > 0 ? n : 100;
}
