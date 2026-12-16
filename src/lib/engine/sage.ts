import { codeFor } from "./checks";
import { canonicalRef, round2 } from "./money";
import type { ClientConfig, Employee, PayElement, PayLine, SageLine } from "./types";
import { PAY_ELEMENTS } from "./types";

/**
 * Builds Sage 50 Payroll "import payments" lines: Employee Reference, Payment Reference, Hours, Rate.
 * Hours-based elements go in as hours x rate; amounts go in as 1.00 x amount (the bureau's existing convention).
 * Money is rounded to pence once, here.
 */
export function buildSageLines(lines: PayLine[], config: ClientConfig, employees: Employee[] = []): SageLine[] {
  const out: SageLine[] = [];
  for (const l of lines) {
    if (l.extra) {
      // Adjustment sheet: 1.00 x amount on the label's Sage code. Deductions are marked and go in their own file.
      const deduction = l.extra.kind === "deduction";
      const paymentRef = codeFor(deduction ? config.adjustments?.deductionCodes : config.adjustments?.paymentCodes, l.extra.label);
      if (paymentRef && l.extra.amount) out.push({ employeeRef: l.employeeRef, paymentRef, hours: 1, rate: round2(l.extra.amount), element: "bonus", site: l.site, ...(deduction ? { deduction: true } : {}) });
      continue;
    }
    const refs = config.paymentRefs[l.site] ?? {};
    const push = (element: PayElement, hours: number, rate: number) => {
      const paymentRef = refs[element];
      if (!paymentRef || !hours || !rate) return; // unmapped elements are reported as blockers by runChecks
      out.push({ employeeRef: l.employeeRef, paymentRef, hours: round2(hours), rate: round2(rate), element, site: l.site });
    };
    push("basicHours", l.basicHours, l.basicRate);
    push("overtimeHours", l.overtimeHours, l.overtimeRate);
    push("holidayHours", l.holidayHours, l.holidayRate);
    // Holiday pay as an amount: its own Sage code if set up, otherwise the holiday code as 1.00 x amount.
    if (l.holidayPay) { const paymentRef = refs.holidayPay ?? refs.holidayHours; if (paymentRef) out.push({ employeeRef: l.employeeRef, paymentRef, hours: 1, rate: round2(l.holidayPay), element: "holidayPay", site: l.site }); }
    push("tronc", 1, l.tronc);
    push("tips", 1, l.tips);
    push("bonus", 1, l.bonus);
    push("ssp", 1, l.ssp);
  }
  // One line per person, code and rate: files with a row per shift would otherwise send Sage many lines for one payment.
  const merged = new Map<string, SageLine>();
  for (const x of out) {
    const amount = !["basicHours", "overtimeHours", "holidayHours"].includes(x.element);
    // Keyed on the Sage code, not the site: two pay types that share a code (e.g. two A&E roles) become one line.
    const k = `${x.deduction ? "D" : "P"}|${x.employeeRef}|${x.paymentRef}|${amount ? "amount" : x.rate}`;
    const m = merged.get(k);
    if (!m) merged.set(k, { ...x });
    else if (amount) m.rate = round2(m.rate + x.rate); // amounts: 1.00 x total
    else m.hours = round2(m.hours + x.hours);
  }
  // Sage's own employee reference, when this client's Sage numbers people differently from the client's files.
  if (config.sageEmployeeRef === "sageReference") {
    const sageRef = new Map(employees.map((e) => [canonicalRef(e.employeeRef), e.sageRef ? canonicalRef(e.sageRef) : ""]));
    for (const x of merged.values()) { const r = sageRef.get(x.employeeRef); x.employeeRef = r || `MISSING-${x.employeeRef}`; }
  }
  const num = (r: string) => (/^\d+$/.test(r) ? Number(r) : NaN);
  return [...merged.values()].sort((a, b) => (num(a.employeeRef) - num(b.employeeRef)) || a.employeeRef.localeCompare(b.employeeRef) || a.paymentRef - b.paymentRef);
}

/** Total of the payment lines (what Sage will add to gross). Deduction lines are left out. */
export function sageTotal(lines: SageLine[]) {
  return round2(lines.filter((l) => !l.deduction).reduce((a, l) => a + round2(l.hours * l.rate), 0));
}

/** People with pay but no Sage employee reference, when the client's Sage import uses Sage's own references. */
export function missingSageRefs(lines: SageLine[]) {
  return [...new Set(lines.filter((l) => l.employeeRef.startsWith("MISSING-")).map((l) => l.employeeRef.slice(8)))];
}

/** CSV text for Sage. Plain numbers by default; optional legacy "£" formatting. Use CRLF as Windows tools expect. */
export function sageCsv(lines: SageLine[], opts: { poundSign?: boolean } = {}): string {
  const fmtRate = (n: number) => opts.poundSign ? `"£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}"` : n.toFixed(2);
  const rows = ["Employee Reference,Payment Reference,Hours,Rate", ...lines.map((l) => `${l.employeeRef},${l.paymentRef},${l.hours.toFixed(2)},${fmtRate(l.rate)}`)];
  return rows.join("\r\n") + "\r\n";
}

export const elementLabel = (e: PayElement) => PAY_ELEMENTS.find((p) => p.key === e)?.label ?? e;

/** Parses an existing Sage payment import (used to compare against what staff produced by hand). */
export function parseSageCsv(text: string): Omit<SageLine, "element" | "site">[] {
  const rows = text.split(/\r?\n/).filter((r) => r.trim()).slice(1);
  return rows.map((r) => {
    const cells: string[] = [];
    let cur = "", q = false;
    for (const ch of r) { if (ch === '"') q = !q; else if (ch === "," && !q) { cells.push(cur); cur = ""; } else cur += ch; }
    cells.push(cur);
    const n = (s: string) => Number(s.replace(/[^0-9.-]/g, ""));
    return { employeeRef: cells[0].trim(), paymentRef: n(cells[1]), hours: round2(n(cells[2])), rate: round2(n(cells[3])) };
  });
}
