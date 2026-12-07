import { round2 } from "./money";

export interface BankPayment { amount: number; name: string; accountNumber: string; sortCode: string; reference: string }
export interface BankFile { header: string[]; debit: string[]; payments: BankPayment[]; total: number; count: number }

/** Parses the bank's H/D/C/T payment CSV produced from Sage (one record type per line). */
export function parseBankFile(text: string): BankFile {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const file: BankFile = { header: [], debit: [], payments: [], total: 0, count: 0 };
  for (const line of lines) {
    const c = line.split(",");
    if (c[0] === "H") file.header = c;
    else if (c[0] === "D") file.debit = c;
    else if (c[0] === "C") file.payments.push({ amount: Number(c[1]), name: (c[2] ?? "").trim(), accountNumber: (c[3] ?? "").trim(), sortCode: (c[4] ?? "").trim(), reference: (c[5] ?? "").trim() });
  }
  file.count = file.payments.length;
  file.total = round2(file.payments.reduce((a, p) => a + p.amount, 0));
  return file;
}

export interface BankCheck { level: "ok" | "warning" | "error"; message: string }

/** Checks the bank file on its own and against the approved net pay. Never shows full account numbers. */
export function checkBankFile(file: BankFile, expected?: { netPay?: number; employees?: number }): BankCheck[] {
  const out: BankCheck[] = [];
  const badSort = file.payments.filter((p) => !/^\d{6}$/.test(p.sortCode));
  const badAcc = file.payments.filter((p) => !/^\d{8}$/.test(p.accountNumber));
  const zero = file.payments.filter((p) => !(p.amount > 0));
  const dupAcc = Object.entries(file.payments.reduce<Record<string, number>>((m, p) => { const k = p.sortCode + p.accountNumber; m[k] = (m[k] ?? 0) + 1; return m; }, {})).filter(([, n]) => n > 1);
  out.push(badSort.length ? { level: "error", message: `${badSort.length} sort code(s) are not 6 digits (${badSort.map((p) => p.name).join(", ")}). Leading zeros may have been lost.` } : { level: "ok", message: "All sort codes are 6 digits." });
  out.push(badAcc.length ? { level: "error", message: `${badAcc.length} account number(s) are not 8 digits (${badAcc.map((p) => p.name).join(", ")}).` } : { level: "ok", message: "All account numbers are 8 digits." });
  if (zero.length) out.push({ level: "error", message: `${zero.length} payment(s) of zero or less.` });
  if (dupAcc.length) out.push({ level: "warning", message: `${dupAcc.length} bank account(s) receive more than one payment. Check for duplicates or shared accounts.` });
  if (expected?.netPay !== undefined) {
    const diff = round2(file.total - expected.netPay);
    out.push(diff === 0 ? { level: "ok", message: `Bank file total £${file.total.toFixed(2)} matches approved net pay.` } : { level: "error", message: `Bank file total £${file.total.toFixed(2)} differs from approved net pay £${expected.netPay.toFixed(2)} by £${diff.toFixed(2)}.` });
  }
  if (expected?.employees !== undefined) out.push(file.count === expected.employees ? { level: "ok", message: `${file.count} payments, matching ${expected.employees} employees.` } : { level: "warning", message: `${file.count} payments but ${expected.employees} employees on the payroll.` });
  return out;
}
