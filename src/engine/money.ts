/** Money and number helpers. All money is rounded to pence at a single, defined point. */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Parses spreadsheet cells like " £ 1,318.03 ", "£ -", "", 12.71, null into a number (0 for blank/dash). */
export function parseNumber(v: unknown): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "object" && v !== null && "result" in v) return parseNumber((v as { result: unknown }).result);
  let s = String(v).replace(/[ \s]/g, "").replace(/[£$€]/g, "").replace(/,/g, "");
  if (s === "" || s === "-" || s === "–") return 0;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  const n = Number(s);
  if (!Number.isFinite(n)) return NaN;
  return neg ? -n : n;
}

export const gbp = (n: number) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
