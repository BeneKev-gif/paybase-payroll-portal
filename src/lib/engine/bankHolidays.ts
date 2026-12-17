/**
 * Bank holidays in England and Wales (from gov.uk/bank-holidays), used to move pay days and cut-offs off days the
 * banks are shut. Scotland and Northern Ireland have extra days that aren't listed here. Add each new year's dates
 * when gov.uk publishes them: after the last listed year, `knownUntil` lets screens warn that dates aren't checked.
 */
export const BANK_HOLIDAYS_EW: readonly string[] = [
  "2025-01-01", "2025-04-18", "2025-04-21", "2025-05-05", "2025-05-26", "2025-08-25", "2025-12-25", "2025-12-26",
  "2026-01-01", "2026-04-03", "2026-04-06", "2026-05-04", "2026-05-25", "2026-08-31", "2026-12-25", "2026-12-28",
  "2027-01-01", "2027-03-26", "2027-03-29", "2027-05-03", "2027-05-31", "2027-08-30", "2027-12-27", "2027-12-28",
  "2028-01-03", "2028-04-14", "2028-04-17", "2028-05-01", "2028-05-29", "2028-08-28", "2028-12-25", "2028-12-26",
];
const SET = new Set(BANK_HOLIDAYS_EW);
export const knownUntil = "2028-12-31";

export const isBankHoliday = (iso: string) => SET.has(iso);
const shift = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Monday to Friday and not a bank holiday. */
export const isWorkingDay = (iso: string) => { const w = new Date(`${iso}T00:00:00Z`).getUTCDay(); return w !== 0 && w !== 6 && !SET.has(iso); };
/** The day itself if the banks are open, else the working day before it (how pay days on a weekend or bank holiday move). */
export const workingDayOnOrBefore = (iso: string) => { let d = iso; while (!isWorkingDay(d)) d = shift(d, -1); return d; };
/** The working day `n` working days before `iso`. */
export const workingDaysBefore = (iso: string, n: number) => { let d = iso; for (let left = n; left > 0; ) { d = shift(d, -1); if (isWorkingDay(d)) left--; } return d; };
/** Why a day isn't a working day, in words, or null. */
export const nonWorkingReason = (iso: string) => SET.has(iso) ? "a bank holiday" : [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay()) ? "a weekend" : null;
