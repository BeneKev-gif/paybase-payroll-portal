/**
 * Parsers for the reports Sage 50 Payroll produces after a run, plus the reconciliation that replaces the manual tie-out:
 * approved client data -> Sage payment summary -> bank file, employee by employee.
 *
 * All parsers take a sheet as rows of cells (as read from .xlsx/.csv) and find columns by header text, so a column
 * moving in a later Sage version does not silently break them. A missing column is reported, not guessed.
 */
import type { Employee, PayLine } from "./types";
import { payAmounts } from "./checks";
import { normHeader } from "./mapping";
import { parseNumber, round2 } from "./money";
import { parseBankFile, type BankFile, type BankPayment } from "./bank";

type Cell = string | number | boolean | Date | null | undefined;
type Sheet = Cell[][];

const str = (c: Cell) => (c instanceof Date ? c.toISOString().slice(0, 10) : String(c ?? "").trim());
const ref = (c: Cell) => {
  const s = str(c);
  return /^\d+(\.0+)?$/.test(s) ? String(parseInt(s, 10)) : s;
};
const num = (c: Cell) => {
  const n = typeof c === "number" ? c : parseNumber(c);
  return Number.isFinite(n) ? round2(n) : 0;
};

/** Accepts ISO dates, Excel date cells, Excel serial numbers and dd/mm/yyyy. */
export function toIsoDate(c: Cell): string | null {
  if (c === null || c === undefined || c === "") return null;
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  if (typeof c === "number" && c > 10000 && c < 80000) return new Date(Date.UTC(1899, 11, 30) + c * 86400000).toISOString().slice(0, 10);
  const s = String(c).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

/** Finds the header row and the index of each wanted column. Headers may contain line breaks ("Total\rGross"). */
function locate(sheet: Sheet, wanted: Record<string, string[]>, required: string[]) {
  for (let i = 0; i < Math.min(sheet.length, 30); i++) {
    const heads = (sheet[i] ?? []).map(normHeader);
    const cols: Record<string, number> = {};
    for (const [key, names] of Object.entries(wanted)) {
      const idx = heads.findIndex((h) => names.some((n) => h === normHeader(n)));
      if (idx >= 0) cols[key] = idx;
    }
    if (required.every((k) => k in cols)) return { headerRow: i, cols };
  }
  return null;
}

export class ReportFormatError extends Error {}

// ---------------------------------------------------------------- Employee Details - Personal

export interface SageEmployeeRecord {
  /** Sage's own reference, when the report also shows a different works number (which becomes employeeRef). */
  sageRef?: string;
  employeeRef: string;
  forename: string;
  surname: string;
  dateOfBirth: string | null;
  niNumber: string | null;
  niCategory: string | null;
  taxCode: string | null;
  payFrequency: string | null;
  startDate: string | null;
  payMethod: string | null;
}

/**
 * Sage "Employee Details - Personal" report. One employee per block: the first row holds the reference and data,
 * the following rows hold address lines and email in the name column. Address and email are deliberately NOT read:
 * the portal does not need them, so it does not hold them.
 */
export function parseSageEmployeeDetails(sheet: Sheet): SageEmployeeRecord[] {
  const found = locate(sheet, {
    ref: ["Employee Reference", "Reference", "E'ee Ref"],
    name: ["Employee Name, Address, Email & Mobile", "Employee Name", "Name"],
    dob: ["Date of Birth"],
    ni: ["NI Number"],
    niCat: ["NI Cat", "NI Category"],
    tax: ["Tax Code"],
    freq: ["Pay Frequency"],
    start: ["Start Date"],
    method: ["Pay Method"],
    works: ["Works Number", "Works No", "Works No."],
  }, ["ref", "name", "dob", "ni"]);
  if (!found) throw new ReportFormatError("This does not look like the Sage Employee Details report: no row with Employee Reference, Name, Date of Birth and NI Number.");
  const { headerRow, cols } = found;
  const out: SageEmployeeRecord[] = [];
  for (const row of sheet.slice(headerRow + 1)) {
    const r = ref(row[cols.ref]);
    if (!r || !/^[A-Za-z0-9-]+$/.test(r)) continue; // address and blank lines have no reference
    const full = str(row[cols.name]).replace(/\s+/g, " ");
    const parts = full.split(" ");
    const get = (k: string) => (k in cols ? str(row[cols[k]]) || null : null);
    // Some Sage companies number people themselves (1, 2, 3...) and keep the client's number as the works number.
    // Then the client's number is the one the portal goes by, and Sage's reference is kept for the import file.
    const works = "works" in cols ? ref(row[cols.works]) : "";
    out.push({
      employeeRef: works || r,
      ...(works && works !== r ? { sageRef: r } : {}),
      forename: parts[0] ?? "",
      surname: parts.slice(1).join(" "),
      dateOfBirth: toIsoDate(row[cols.dob]),
      niNumber: get("ni")?.replace(/\s/g, "").toUpperCase() ?? null,
      niCategory: get("niCat"),
      taxCode: get("tax"),
      payFrequency: get("freq"),
      startDate: "start" in cols ? toIsoDate(row[cols.start]) : null,
      payMethod: get("method"),
    });
  }
  return out;
}

// ---------------------------------------------------------------- Payment Summary (Part 1 and Part 2)

export interface PaymentSummaryRow {
  employeeRef: string;
  name: string;
  gross: number;
  paye: number;
  employeeNic: number;
  employeePension: number;
  studentLoan: number;
  ssp: number;
  net: number;
  // Part 2 (optional)
  niableEarnings?: number;
  employerNic?: number;
  employerPension?: number;
  taxCode?: string;
  niCategory?: string;
}

/** Sage "Payment Summary (Part 1)": per-employee gross, deductions and net. */
export function parsePaymentSummaryPart1(sheet: Sheet): PaymentSummaryRow[] {
  const found = locate(sheet, {
    ref: ["E'ee Ref", "Employee Ref", "Employee Reference", "Works Number", "Works No"],
    name: ["Employee Name"],
    gross: ["Total Gross"],
    paye: ["PAYE"],
    eeNic: ["Employee NIC"],
    eePen: ["Employee Pension*", "Employee Pension"],
    sl: ["Student Loan"],
    ssp: ["SSP"],
    net: ["Net Pay"],
  }, ["ref", "gross", "net"]);
  if (!found) throw new ReportFormatError("This does not look like Sage Payment Summary Part 1: no row with E'ee Ref, Total Gross and Net Pay.");
  const { headerRow, cols } = found;
  const g = (row: Cell[], k: string) => (k in cols ? num(row[cols[k]]) : 0);
  return sheet.slice(headerRow + 1).filter((row) => /^\d+$/.test(ref(row[cols.ref]))).map((row) => ({
    employeeRef: ref(row[cols.ref]),
    name: "name" in cols ? str(row[cols.name]) : "",
    gross: g(row, "gross"), paye: g(row, "paye"), employeeNic: g(row, "eeNic"), employeePension: g(row, "eePen"),
    studentLoan: g(row, "sl"), ssp: g(row, "ssp"), net: g(row, "net"),
  }));
}

/** Sage "Payment Summary (Part 2)": employer NI and pension. Merged into Part 1 rows by employee reference. */
export function mergePaymentSummaryPart2(part1: PaymentSummaryRow[], sheet: Sheet): { rows: PaymentSummaryRow[]; unmatched: string[] } {
  const found = locate(sheet, {
    ref: ["E'ee Ref", "Employee Ref", "Works Number", "Works No"],
    niable: ["NI'able Earnings"],
    erNic: ["Employer NI Contribution"],
    erPen: ["Employer Pension*", "Employer Pension"],
    tax: ["Tax Code"],
    niCat: ["NI Cat"],
  }, ["ref", "erNic"]);
  if (!found) throw new ReportFormatError("This does not look like Sage Payment Summary Part 2: no row with E'ee Ref and Employer NI Contribution.");
  const { headerRow, cols } = found;
  const byRef = new Map(part1.map((r) => [r.employeeRef, { ...r }]));
  const unmatched: string[] = [];
  for (const row of sheet.slice(headerRow + 1)) {
    const r = ref(row[cols.ref]);
    if (!/^\d+$/.test(r)) continue;
    const target = byRef.get(r);
    if (!target) { unmatched.push(r); continue; }
    target.niableEarnings = "niable" in cols ? num(row[cols.niable]) : undefined;
    target.employerNic = num(row[cols.erNic]);
    target.employerPension = "erPen" in cols ? num(row[cols.erPen]) : undefined;
    target.taxCode = "tax" in cols ? str(row[cols.tax]) : undefined;
    target.niCategory = "niCat" in cols ? str(row[cols.niCat]) : undefined;
  }
  return { rows: [...byRef.values()], unmatched };
}

// ---------------------------------------------------------------- Bank files

const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Second bank layout seen for Beast: a headed CSV with name, reference, receiverType, amount, currency, sortCode,
 * accountNumber. Values are returned as text so leading zeros survive.
 */
export function parseBankCsvWithHeaders(text: string): BankFile {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const head = (lines[0] ?? "").split(",").map(normHeader);
  // Banks name these columns differently ("Payee name", "Bank account number", "Payment reference"...).
  const at = (...names: string[]) => head.findIndex((h) => names.map(normHeader).includes(h));
  const iName = at("name", "payee name", "payee", "account name", "beneficiary name", "beneficiary", "employee name");
  const iAmt = at("amount", "net pay", "payment amount", "value");
  const iSort = at("sortCode", "sort code", "bank sort code");
  const iAcc = at("accountNumber", "account number", "bank account number", "account no");
  const iRef = at("reference", "payment reference", "bacs ref", "bacs reference", "ref");
  if (iName < 0 || iAmt < 0 || iSort < 0 || iAcc < 0) throw new ReportFormatError("This isn't a bank payment file we recognise: it needs columns for the name, amount, sort code and account number.");
  const payments: BankPayment[] = lines.slice(1).map((l) => {
    const c = l.split(",");
    return { name: (c[iName] ?? "").trim(), amount: Number(String(c[iAmt] ?? "").replace(/[£,\s]/g, "")), sortCode: (c[iSort] ?? "").replace(/\D/g, ""), accountNumber: (c[iAcc] ?? "").replace(/\D/g, ""), reference: iRef >= 0 ? (c[iRef] ?? "").trim() : "" };
  });
  return { header: [], debit: [], payments, count: payments.length, total: round2(payments.reduce((a, p) => a + p.amount, 0)) };
}

/** Reads either bank CSV layout: the H/D/C/T file or the headed name/amount/sortCode/accountNumber file. */
export function parseAnyBankCsv(text: string): BankFile {
  const first = text.replace(/^\uFEFF/, "").trimStart().split(/\r?\n/, 1)[0] ?? "";
  return /^H,/.test(first) ? parseBankFile(text) : parseBankCsvWithHeaders(text);
}

/** Sage "BACS Pay Transfer Report" (xlsx). Sort codes arrive as 77-13-01; dashes are removed. Totals row ignored. */
export function parseBacsReport(sheet: Sheet): BankFile {
  const found = locate(sheet, { name: ["Account Name"], sort: ["Sort Code"], acc: ["Account No.", "Account Number"], net: ["Net Pay"], ref: ["BACS Ref"] }, ["name", "sort", "acc", "net"]);
  if (!found) throw new ReportFormatError("This does not look like the Sage BACS Pay Transfer Report.");
  const { headerRow, cols } = found;
  const payments: BankPayment[] = sheet.slice(headerRow + 1).filter((row) => str(row[cols.name])).map((row) => ({
    name: str(row[cols.name]).replace(/\s+/g, " "),
    sortCode: digits(str(row[cols.sort])),
    accountNumber: str(row[cols.acc]),
    amount: num(row[cols.net]),
    reference: "ref" in cols ? str(row[cols.ref]) : "",
  }));
  return { header: [], debit: [], payments, count: payments.length, total: round2(payments.reduce((a, p) => a + p.amount, 0)) };
}

// ---------------------------------------------------------------- Reconciliation

export type ReconStatus = "ok" | "pension_refund" | "gross_differs" | "not_in_sage" | "not_in_approved" | "net_differs" | "no_bank_payment";

export interface ReconRow {
  employeeRef: string;
  name: string;
  approvedGross: number | null;
  sageGross: number | null;
  grossDiff: number;
  sageNet: number | null;
  bankAmount: number | null;
  bankMatchedBy: "reference" | "account" | "name" | "amount" | null;
  statuses: ReconStatus[];
}

export interface Reconciliation {
  rows: ReconRow[];
  unmatchedBankPayments: { name: string; amount: number }[];
  totals: {
    approvedGross: number; sageGross: number; sageNet: number; bankTotal: number | null;
    paye: number; employeeNic: number; employerNic: number; employeePension: number; employerPension: number;
  };
  ok: boolean;
}

const nameKey = (s: string) => s.toLowerCase().replace(/^(mr|mrs|ms|miss|dr)\.?\s+/, "").replace(/[^a-z ]/g, " ").split(/\s+/).filter(Boolean);

/**
 * Ties the approved client data to Sage's payment summary and to the bank file, employee by employee.
 * The bank file carries no employee reference, so payments are matched by bank account (from the employee list),
 * then by surname, then by a unique amount equal to Sage net pay. Anything left over is reported, never forced.
 */
export function reconcile(input: { approvedLines: PayLine[]; summary: PaymentSummaryRow[]; bank?: BankFile | null; employees?: Employee[]; tolerance?: number }): Reconciliation {
  const tol = input.tolerance ?? 0.005;
  const approved = new Map<string, { gross: number; name: string }>();
  for (const l of input.approvedLines) if (!approved.has(l.employeeRef)) approved.set(l.employeeRef, { gross: 0, name: `${l.forename} ${l.surname}`.trim() });
  for (const p of payAmounts(input.approvedLines)) { const a = approved.get(p.employeeRef)!; a.gross = round2(a.gross + p.amount); }
  const summary = new Map(input.summary.map((s) => [s.employeeRef, s]));
  const emp = new Map((input.employees ?? []).map((e) => [e.employeeRef, e]));
  const refs = [...new Set([...approved.keys(), ...summary.keys()])].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));

  const pool = input.bank ? input.bank.payments.map((p) => ({ ...p, used: false })) : [];
  const take = (pred: (p: (typeof pool)[number]) => boolean) => {
    const hits = pool.filter((p) => !p.used && pred(p));
    if (hits.length !== 1) return null;
    hits[0].used = true;
    return hits[0];
  };

  const rows: ReconRow[] = refs.map((r) => {
    const a = approved.get(r), s = summary.get(r), e = emp.get(r);
    const statuses: ReconStatus[] = [];
    if (!s) statuses.push("not_in_sage");
    if (!a) statuses.push("not_in_approved");
    const grossDiff = round2((s?.gross ?? 0) - (a?.gross ?? 0));
    // An opt-out refund: Sage adds the refunded pension to gross (and shows a negative employee pension). Expected, not an error.
    if (a && s && Math.abs(grossDiff) > tol) statuses.push(s.employeePension < 0 && Math.abs(grossDiff + s.employeePension) <= tol ? "pension_refund" : "gross_differs");

    let bankAmount: number | null = null, by: ReconRow["bankMatchedBy"] = null;
    if (input.bank && s && s.net > 0) {
      // The bank reference usually carries the employee number ("OSG 102423"): the surest match, as bank files cut names short.
      const refRe = /^\d+$/.test(r) ? new RegExp(`(^|\\D)0*${r}(\\D|$)`) : null;
      let hit = refRe ? take((p) => refRe.test(p.reference)) : null;
      if (hit) by = "reference";
      if (!hit && e?.accountNumber && e?.sortCode) hit = take((p) => digits(p.sortCode) === digits(e.sortCode!) && p.accountNumber === e.accountNumber);
      if (hit && !by) by = "account";
      if (!hit) {
        const sur = nameKey(e?.surname ?? s.name.split(" ").slice(1).join(" "));
        hit = sur.length ? take((p) => { const k = nameKey(p.name); return sur.every((w) => k.includes(w)); }) : null;
        if (hit) by = "name";
      }
      if (!hit) { hit = take((p) => Math.abs(p.amount - s.net) <= tol); if (hit) by = "amount"; }
      if (hit) {
        bankAmount = hit.amount;
        if (Math.abs(hit.amount - s.net) > tol) statuses.push("net_differs");
      } else statuses.push("no_bank_payment");
    }
    if (!statuses.length) statuses.push("ok");
    return {
      employeeRef: r, name: s?.name || a?.name || e?.surname || "",
      approvedGross: a?.gross ?? null, sageGross: s?.gross ?? null, grossDiff,
      sageNet: s?.net ?? null, bankAmount, bankMatchedBy: by, statuses,
    };
  });

  const sum = (f: (s: PaymentSummaryRow) => number | undefined) => round2(input.summary.reduce((t, s) => t + (f(s) ?? 0), 0));
  const unmatchedBankPayments = pool.filter((p) => !p.used).map((p) => ({ name: p.name, amount: p.amount }));
  const totals = {
    approvedGross: round2([...approved.values()].reduce((t, a) => t + a.gross, 0)),
    sageGross: sum((s) => s.gross), sageNet: sum((s) => s.net), bankTotal: input.bank ? input.bank.total : null,
    paye: sum((s) => s.paye), employeeNic: sum((s) => s.employeeNic), employerNic: sum((s) => s.employerNic),
    employeePension: sum((s) => s.employeePension), employerPension: sum((s) => s.employerPension),
  };
  const ok = rows.every((r) => r.statuses.every((x) => x === "ok" || x === "pension_refund")) && unmatchedBankPayments.length === 0 &&
    (totals.bankTotal === null || Math.abs(totals.bankTotal - totals.sageNet) <= tol);
  return { rows, unmatchedBankPayments, totals, ok };
}

/** Compares the Sage employee report with the portal's employee list and says what would change. */
export function diffEmployees(current: Employee[], incoming: SageEmployeeRecord[]) {
  const cur = new Map(current.map((e) => [e.employeeRef, e]));
  const added: SageEmployeeRecord[] = [], changed: { ref: string; fields: string[] }[] = [];
  for (const r of incoming) {
    const e = cur.get(r.employeeRef);
    if (!e) { added.push(r); continue; }
    const fields: string[] = [];
    if ((e.dateOfBirth ?? null) !== r.dateOfBirth && r.dateOfBirth) fields.push("date of birth");
    if ((e.niNumber ?? null) !== r.niNumber && r.niNumber) fields.push("NI number");
    if ((e.startDate ?? null) !== r.startDate && r.startDate) fields.push("start date");
    if (fields.length) changed.push({ ref: r.employeeRef, fields });
  }
  const inSage = new Set(incoming.map((r) => r.employeeRef));
  const missingFromSage = current.filter((e) => !inSage.has(e.employeeRef) && !e.leaveDate).map((e) => e.employeeRef);
  return { added, changed, missingFromSage };
}
