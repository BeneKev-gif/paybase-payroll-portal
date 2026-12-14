import { describe, expect, it } from "vitest";
import { parseAnyBankCsv, reconcile, checkBankFile } from "../src/engine";
import type { PayLine } from "../src/engine";

// Synthetic data only.
const line = (employeeRef: string, forename: string, surname: string, hours: number): PayLine => ({ rowNumber: 1, employeeRef, forename, surname, site: "Main", comment: "", basicHours: hours, basicRate: 13.5, overtimeHours: 0, overtimeRate: 0, holidayHours: 0, holidayRate: 0, tronc: 0, tips: 0, bonus: 0, ssp: 0, deductions: 0, total: null });
const summary = (employeeRef: string, name: string, gross: number, net: number, employeePension = 0) => ({ employeeRef, name, gross, paye: 0, employeeNic: 0, employeePension, studentLoan: 0, ssp: 0, net });

describe("bank file with headings", () => {
  it("reads a bank's bulk-payment layout and cleans sort codes", () => {
    const f = parseAnyBankCsv("Payment reference,Payee name,Sort code,Bank account number,Bank account type,Amount\nX 101,Ann Able,08-92-49,07106732,Personal,100.50\n");
    expect(f.payments[0]).toMatchObject({ name: "Ann Able", sortCode: "089249", accountNumber: "07106732", amount: 100.5, reference: "X 101" });
    expect(checkBankFile(f).every((c) => c.level === "ok")).toBe(true);
  });
});

describe("tie-out", () => {
  it("matches bank payments by the employee number in the reference, even when names are cut short", () => {
    const bank = parseAnyBankCsv("H,20261204,1\nD,20261218,X\nC,500.00,MR RAJA MUJTABA KH,11111111,111111,X 102423\nC,900.00,ADIL KHAN,22222222,222222,X 102464\n");
    const r = reconcile({ approvedLines: [line("102423", "Raja", "Khan", 40), line("102464", "Adil", "Khan", 80)], summary: [summary("102423", "Raja Mujtaba Khan", 540, 500), summary("102464", "Adil Khan", 1080, 900)], bank });
    expect(r.rows.map((x) => [x.employeeRef, x.bankAmount, x.bankMatchedBy, x.statuses[0]])).toEqual([["102423", 500, "reference", "ok"], ["102464", 900, "reference", "ok"]]);
    expect(r.ok).toBe(true);
  });
  it("treats an opt-out pension refund added by Sage as expected", () => {
    const r = reconcile({ approvedLines: [line("102412", "Kyle", "Bee", 37)], summary: [summary("102412", "Kyle Bee", 549.21, 549.21, -49.71)] });
    expect(r.rows[0].statuses).toEqual(["pension_refund"]);
    expect(r.ok).toBe(true);
  });
});
