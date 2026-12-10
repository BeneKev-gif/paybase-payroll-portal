/**
 * What we still need for each employee before they can be paid and reported to HMRC properly.
 * Shown to the client on their People page so they can fill gaps before payroll, not during it.
 */
export interface EmployeeLike {
  dateOfBirth?: string | null; niNumber?: string | null; sortCode?: string | null; accountNumber?: string | null;
  startDate?: string | null; leaveDate?: string | null; details?: Record<string, string> | null;
}
export type InfoField = "dateOfBirth" | "niNumber" | "gender" | "address" | "startDate" | "starterStatement" | "bank";
export interface MissingInfo { field: InfoField; label: string; why: string; optional?: boolean }

/** 6 April of the tax year that `on` falls in. */
export function taxYearStart(on: string): string {
  const [y, m, d] = on.split("-").map(Number);
  const year = m > 4 || (m === 4 && d >= 6) ? y : y - 1;
  return `${year}-04-06`;
}

export function missingEmployeeInfo(e: EmployeeLike, today = new Date().toISOString().slice(0, 10)): MissingInfo[] {
  if (e.leaveDate && e.leaveDate < today) return [];
  const d = e.details ?? {};
  const out: MissingInfo[] = [];
  if (!e.dateOfBirth) out.push({ field: "dateOfBirth", label: "Date of birth", why: "HMRC needs it, and it decides their minimum wage rate." });
  if (!d.gender) out.push({ field: "gender", label: "Gender", why: "HMRC needs it on the first payroll submission." });
  if (!d.address || !d.postcode) out.push({ field: "address", label: "Home address", why: e.niNumber ? "HMRC needs it on the first payroll submission." : "Without an NI number, HMRC finds them from their address." });
  if (!e.startDate) out.push({ field: "startDate", label: "Start date", why: "So we pay them from the right day and tell HMRC when they joined." });
  // A starter statement only matters for someone who joined this tax year.
  if (e.startDate && e.startDate >= taxYearStart(today) && !d.starterStatement)
    out.push({ field: "starterStatement", label: "Starter statement (A, B or C)", why: "It sets their tax code. Without it they pay emergency tax." });
  if (!e.sortCode || !e.accountNumber) out.push({ field: "bank", label: "Bank details", why: "We can't pay them without them." });
  if (!e.niNumber) out.push({ field: "niNumber", label: "NI number", why: "Add it if they have one. They can still be paid without it.", optional: true });
  return out;
}
