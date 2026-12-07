/**
 * National Minimum Wage / National Living Wage rates by effective date.
 * Source: GOV.UK "National Minimum Wage and National Living Wage rates". Update every April.
 * Bureau must confirm each new year's table before it goes live.
 */
export interface NmwRateSet { effectiveFrom: string; age21Plus: number; age18to20: number; under18: number; apprentice: number }

export const NMW_RATES: NmwRateSet[] = [
  { effectiveFrom: "2024-04-01", age21Plus: 11.44, age18to20: 8.6, under18: 6.4, apprentice: 6.4 },
  { effectiveFrom: "2025-04-01", age21Plus: 12.21, age18to20: 10.0, under18: 7.55, apprentice: 7.55 },
  { effectiveFrom: "2026-04-01", age21Plus: 12.71, age18to20: 10.85, under18: 8.0, apprentice: 8.0 },
];

export function ratesOn(dateIso: string): NmwRateSet {
  const sorted = [...NMW_RATES].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  let current = sorted[0];
  for (const r of sorted) if (r.effectiveFrom <= dateIso) current = r;
  return current;
}

export function ageOn(dobIso: string, onIso: string): number {
  const [y, m, d] = dobIso.split("-").map(Number);
  const [oy, om, od] = onIso.split("-").map(Number);
  let age = oy - y;
  if (om < m || (om === m && od < d)) age--;
  return age;
}

export interface NmwBand { rate: number; band: string }

/**
 * Applicable minimum rate. Age is taken at the start of the pay reference period.
 * Apprentice rate applies to apprentices under 19, or in the first year of their apprenticeship.
 * Returns null band information when age is unknown (caller decides how to treat it).
 */
export function applicableRate(opts: { periodStart: string; dob?: string | null; isApprentice?: boolean; apprenticeStartDate?: string | null }): NmwBand | null {
  const rates = ratesOn(opts.periodStart);
  if (!opts.dob) return null;
  const age = ageOn(opts.dob, opts.periodStart);
  if (opts.isApprentice) {
    const firstYear = opts.apprenticeStartDate ? ageOn(opts.apprenticeStartDate, opts.periodStart) < 1 : false;
    if (age < 19 || firstYear) return { rate: rates.apprentice, band: "Apprentice rate" };
  }
  if (age >= 21) return { rate: rates.age21Plus, band: "National Living Wage (21 and over)" };
  if (age >= 18) return { rate: rates.age18to20, band: "18 to 20 rate" };
  return { rate: rates.under18, band: "Under 18 rate" };
}
