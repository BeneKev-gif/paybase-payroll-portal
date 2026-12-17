/**
 * What we still need for each employee before they can be paid and reported to HMRC properly.
 * Shown to the client on their People page so they can fill gaps before payroll, not during it.
 */
import { isWorkingDay } from "./bankHolidays";

export interface EmployeeLike {
  dateOfBirth?: string | null; niNumber?: string | null; sortCode?: string | null; accountNumber?: string | null;
  startDate?: string | null; leaveDate?: string | null; details?: Record<string, string> | null;
}
export type InfoField = "dateOfBirth" | "niNumber" | "gender" | "address" | "startDate" | "starterStatement" | "bank";
export interface MissingInfo { field: InfoField; label: string; why: string; optional?: boolean }

/**
 * Details we ask for before someone is paid. Anything else is optional (shown, never chased). A per-client setting
 * (config.requiredDetails) overrides this once the payroll team's own list is agreed.
 */
export const DEFAULT_REQUIRED_DETAILS: InfoField[] = ["dateOfBirth", "gender", "address", "startDate", "bank"];
export const requiredDetails = (config?: { requiredDetails?: string[] } | null): InfoField[] => (config?.requiredDetails as InfoField[] | undefined) ?? DEFAULT_REQUIRED_DETAILS;

/** 6 April of the tax year that `on` falls in. */
export function taxYearStart(on: string): string {
  const [y, m, d] = on.split("-").map(Number);
  const year = m > 4 || (m === 4 && d >= 6) ? y : y - 1;
  return `${year}-04-06`;
}

export function missingEmployeeInfo(e: EmployeeLike, today = new Date().toISOString().slice(0, 10), required: InfoField[] = DEFAULT_REQUIRED_DETAILS): MissingInfo[] {
  return listMissing(e, today).map((m) => ({ ...m, optional: !required.includes(m.field) }));
}

function listMissing(e: EmployeeLike, today: string): MissingInfo[] {
  if (e.leaveDate && e.leaveDate < today) return [];
  const d = e.details ?? {};
  // Already on the client's Sage payroll: Sage holds their details, so the client isn't asked for them again.
  if (d.inSage === "yes") return [];
  const out: MissingInfo[] = [];
  if (!e.dateOfBirth) out.push({ field: "dateOfBirth", label: "Date of birth", why: "HMRC needs it, and it decides their minimum wage rate." });
  if (!d.gender) out.push({ field: "gender", label: "Gender", why: "HMRC needs it on the first payroll submission." });
  if (!d.address || !d.postcode) out.push({ field: "address", label: "Home address", why: e.niNumber ? "HMRC needs it on the first payroll submission." : "Without an NI number, HMRC finds them from their address." });
  if (!e.startDate) out.push({ field: "startDate", label: "Start date", why: "So we pay them from the right day and tell HMRC when they joined." });
  // A starter statement only matters for someone who joined this tax year.
  // Not strictly needed to pay them: without it HMRC's default code (0T, non-cumulative) applies until HMRC sends one.
  if (e.startDate && e.startDate >= taxYearStart(today) && !d.starterStatement)
    out.push({ field: "starterStatement", label: "Starter statement (A, B or C)", why: "It sets their tax code. Without it they pay emergency tax until HMRC sends a code." });
  if (!e.sortCode || !e.accountNumber) out.push({ field: "bank", label: "Bank details", why: "We can't pay them without them." });
  if (!e.niNumber) out.push({ field: "niNumber", label: "NI number", why: "Add it if they have one. They can still be paid without it." });
  return out;
}

/**
 * Kevin's rule: the final cut-off for hours, changes and new starters is 48 working hours before pay day, i.e. two
 * whole working days (Monday to Friday) are left before pay day. Later changes go in the next payroll.
 * Thursday pay day: due by the end of Monday. Monday pay day: due by the end of Wednesday. Bank holidays (England and
 * Wales) don't count as working days, so a cut-off over Easter or Christmas comes earlier.
 */
export const CUTOFF_WORKING_DAYS = 2;
const shiftDay = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The day by whose end hours are due (UK time). */
export function cutoffDay(payDate: string): string {
  let d = payDate;
  for (let left = CUTOFF_WORKING_DAYS; left > 0; ) { d = shiftDay(d, -1); if (isWorkingDay(d)) left--; }
  return shiftDay(d, -1);
}
export function cutoffAt(payDate: string): Date {
  return new Date(ukMidnight(shiftDay(cutoffDay(payDate), 1)));
}

/** Start of a day in UK time (GMT in winter, BST in summer), as epoch ms. */
export function ukMidnight(isoDate: string): number {
  const utc = Date.parse(`${isoDate}T00:00:00Z`);
  const ukHour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(new Date(utc)));
  return utc - ukHour * 3600e3; // in BST, UK midnight is 23:00 UTC the day before
}

/** The payroll a change made now would miss: the earliest unfinished run whose cut-off has passed. */
export function missedRun<T extends { payDate: string; status: string }>(runs: T[], now = new Date()): T | null {
  const open = runs.filter((r) => r.status !== "completed").sort((a, b) => a.payDate.localeCompare(b.payDate));
  return open.find((r) => cutoffAt(r.payDate) <= now && Date.parse(`${r.payDate}T23:59:59Z`) >= now.getTime()) ?? null;
}
