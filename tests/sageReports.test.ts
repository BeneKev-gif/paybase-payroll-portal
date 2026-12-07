import { describe, expect, it } from "vitest";
import { parseSageEmployeeDetails, parsePaymentSummaryPart1, mergePaymentSummaryPart2, parseAnyBankCsv, parseBacsReport, reconcile, lineGross, type PayLine } from "../src/engine";

const line = (p: Partial<PayLine>): PayLine => ({ rowNumber: 1, employeeRef: "1", forename: "Ann", surname: "Able", site: "Main", comment: "", basicHours: 0, basicRate: 0, overtimeHours: 0, overtimeRate: 0, holidayHours: 0, holidayRate: 0, tronc: 0, tips: 0, bonus: 0, ssp: 0, deductions: 0, total: null, ...p });

describe("Sage reports", () => {
  it("reads the Employee Details report and ignores address lines", () => {
    const sheet = [
      [null, "Employee Reference", "Employee Name, Address, Email & Mobile", "Job Title", "Employment Status Type", "Date of Birth", "Marital Status", "Sex", "Pay Frequency", "NI Number", "NI Cat", "Tax Code", "W1/M1", "Starter Form", "Start Date", "Pay Method"],
      [null, 101, "Ann Marie Able", null, null, "1990-02-03", "Single", "Female", "Fortnightly", "QQ 12 34 56 C", "A", "1257L", 0, "P45", "2025-01-06", "BACS"],
      [null, null, "1 Test Street", null, null, null, null, null, null, null, null, null, null, null, null, null],
      [null, null, "test@example.com", null, null, null, null, null, null, null, null, null, null, null, null, null],
      [null, 102, "Bob Baker", null, null, "15/07/2001", null, null, "Fortnightly", "QQ123457C", "A", "1257L", 0, null, null, "BACS"],
    ];
    const r = parseSageEmployeeDetails(sheet);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ employeeRef: "101", forename: "Ann", surname: "Marie Able", dateOfBirth: "1990-02-03", niNumber: "QQ123456C", startDate: "2025-01-06" });
    expect(r[1].dateOfBirth).toBe("2001-07-15");
    expect(JSON.stringify(r)).not.toContain("Test Street");
  });

  it("reads Payment Summary parts 1 and 2 with line-broken headers", () => {
    const p1 = parsePaymentSummaryPart1([[null, "E'ee\rRef", "Employee\rName", "Total\rGross", "PAYE", "Employee\rNIC", "Employee\rPension*", "Net\rPay"], [null, 101, "A Able", 1000, 100, 50, 20, 830]]);
    expect(p1[0]).toMatchObject({ employeeRef: "101", gross: 1000, net: 830, employeePension: 20 });
    const { rows, unmatched } = mergePaymentSummaryPart2(p1, [[null, "E'ee\r Ref", "Employer NI\rContribution", "Employer\rPension*"], [null, 101, 90, 15], [null, 999, 1, 1]]);
    expect(rows[0]).toMatchObject({ employerNic: 90, employerPension: 15 });
    expect(unmatched).toEqual(["999"]);
  });

  it("reads both bank CSV layouts and the BACS report, keeping leading zeros", () => {
    const hdct = parseAnyBankCsv("H,123456,0001\nD,123456,REF,12345678-123456,\nC,830.00,ANN ABLE,01234567,012345,X\nT,830.00\n");
    const headed = parseAnyBankCsv("name,reference,receiverType,amount,currency,sortCode,accountNumber\nANN ABLE,X,,830,GBP,012345,01234567\n");
    for (const f of [hdct, headed]) { expect(f.total).toBe(830); expect(f.payments[0].sortCode).toBe("012345"); expect(f.payments[0].accountNumber).toBe("01234567"); }
    const bacs = parseBacsReport([[null, "Account Name", null, "Address 1", null, "Address 2", "Post code", "Sort Code", "Account No.", "Net Pay"], [null, "Ann Able", null, "", null, "", "", "01-23-45", "01234567", 830], [null, null, null, null, null, null, null, null, null, 830]]);
    expect(bacs.payments).toHaveLength(1);
    expect(bacs.payments[0].sortCode).toBe("012345");
  });
});

describe("reconciliation", () => {
  const lines = [line({ employeeRef: "101", surname: "Able", basicHours: 10.33, basicRate: 12.71, tronc: 50 }), line({ employeeRef: "102", forename: "Bob", surname: "Baker", basicHours: 20, basicRate: 12.71 })];
  const g1 = lineGross(lines[0]), g2 = lineGross(lines[1]);
  const summary = [
    { employeeRef: "101", name: "A Able", gross: g1, paye: 0, employeeNic: 0, employeePension: 0, studentLoan: 0, ssp: 0, net: 150 },
    { employeeRef: "102", name: "B Baker", gross: g2, paye: 0, employeeNic: 0, employeePension: 0, studentLoan: 0, ssp: 0, net: 240 },
  ];
  it("rounds each payment like Sage does", () => expect(g1).toBe(181.29)); // 10.33 x 12.71 = 131.2943 -> 131.29, + 50

  it("passes when approved data, Sage and the bank file agree", () => {
    const bank = parseAnyBankCsv("name,reference,receiverType,amount,currency,sortCode,accountNumber\nANN ABLE,X,,150,GBP,111111,11111111\nBOB BAKER,X,,240,GBP,222222,22222222\n");
    const r = reconcile({ approvedLines: lines, summary, bank });
    expect(r.ok).toBe(true);
    expect(r.rows.every((x) => x.bankMatchedBy === "name")).toBe(true);
  });

  it("flags a gross difference, a wrong bank amount, a missing employee and a stray payment", () => {
    const bank = parseAnyBankCsv("name,reference,receiverType,amount,currency,sortCode,accountNumber\nANN ABLE,X,,151,GBP,111111,11111111\nCAROL COOK,X,,99,GBP,333333,33333333\n");
    const r = reconcile({ approvedLines: [...lines, line({ employeeRef: "103", surname: "Cook", basicHours: 1, basicRate: 12.71 })], summary: [{ ...summary[0] }, { ...summary[1], gross: g2 + 1 }], bank });
    expect(r.ok).toBe(false);
    const by = Object.fromEntries(r.rows.map((x) => [x.employeeRef, x.statuses]));
    expect(by["101"]).toContain("net_differs");
    expect(by["102"]).toEqual(["gross_differs", "no_bank_payment"]);
    expect(by["103"]).toContain("not_in_sage");
    expect(r.unmatchedBankPayments).toEqual([{ name: "CAROL COOK", amount: 99 }]);
  });
});
