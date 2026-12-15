/** Money and number helpers. All money is rounded to pence at a single, defined point. */
/**
 * Rounds to pence, halves away from zero, as Sage does. Works on the decimal value, so 142.5 x 14.27 (2033.475,
 * held by the computer as 2033.47499...) rounds up to 2033.48 like Sage, not down.
 */
export const round2 = (n: number) => {
  const p = Number((Math.abs(n) * 100).toPrecision(12));
  return (Math.sign(n) * Math.round(p)) / 100 || 0;
};

/** Employee numbers: "000608", "608" and 608 are the same person. Numbers lose leading zeros; anything else is kept. */
export const canonicalRef = (r: unknown) => {
  const s = String(r ?? "").trim();
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, "") : s;
};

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
