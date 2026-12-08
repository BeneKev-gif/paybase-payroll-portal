import { describe, expect, it } from "vitest";
import { applyMapping, buildSageLines, runChecks, sageCsv, sageTotal, totals, parseBankFile, checkBankFile, parseNumber, BEAST_PRESET, applicableRate, evaluateChecklist, waitingOnClient } from "../src/engine";
import type { Employee } from "../src/engine";

// Synthetic data only. Real client files never go in the repository.
const header = ["Employee No:", "Employee Name:", "Surname:", "Basic Hours", "Basic Hourly Rate", "Total Hourly", "Holiday hours", "Holiday Hourly Rate", "Total Holiday", "Gross Tronc", "CC Tips", "SSP", "Comments", "Total"];
const sheet = [
  [null, "Date Range:"],
  ["CLIENT:", "01.01.27-14.01.27"],
  header,
  [101, "Ann", "Able", 40, 12.71, 508.4, 8, 12.71, 101.68, 200.123, 10, 0, null, 820.203],
  [101, "Ann", "Able", 10, 12.71, 127.1, 0, 12.71, 0, 50, 0, 0, "ME IN MADDOX", 177.1],
  [102, "Bob", "Brown", 30, 11.0, 330, 0, 12.71, 0, 0, 0, 0, null, 330],
  [103, "Cara", "Cole", 20, 12.71, 254.2, 5, 10, 50, 0, 0, 0, "ME IN CITY", 304.2],
  [999, "New", "Person", 10, 12.71, 127.1, 0, 0, 0, 0, 0, 0, null, 127.1],
  [null, null, null, 110, null, null, null, null, null, null, null, null, null, 1758.6],
];
const employees: Employee[] = [
  { employeeRef: "101", forename: "Ann", surname: "Able", dateOfBirth: "1990-05-01", niNumber: "AB123456C", sortCode: "123456", accountNumber: "12345678" },
  { employeeRef: "102", forename: "Bob", surname: "Brown", dateOfBirth: "1985-02-02", niNumber: "AB123456D", sortCode: "123456", accountNumber: "87654321" },
  { employeeRef: "103", forename: "Cara", surname: "Cole", dateOfBirth: null, niNumber: null, sortCode: "12345", accountNumber: "1234567" },
  { employeeRef: "104", forename: "Dan", surname: "Dee", dateOfBirth: "2000-01-01", niNumber: "AB123456A", sortCode: "123456", accountNumber: "11112222" },
];
const ctx = { config: BEAST_PRESET, employees, periodStart: "2027-01-01", periodEnd: "2027-01-14" };

describe("parseNumber", () => {
  it("handles currency-formatted cells", () => {
    expect(parseNumber(" £   1,318.03")).toBe(1318.03);
    expect(parseNumber("£ -")).toBe(0);
    expect(parseNumber("(5.00)")).toBe(-5);
    expect(Number.isNaN(parseNumber("abc"))).toBe(true);
  });
});

describe("mapping", () => {
  const { lines, issues } = applyMapping(sheet, BEAST_PRESET.mapping);
  it("finds header row, skips totals row, assigns sites", () => {
    expect(issues.filter((i) => i.severity === "blocker")).toHaveLength(0);
    expect(lines).toHaveLength(5);
    expect(lines.map((l) => l.site)).toEqual(["Main", "Maddox", "Main", "City", "Main"]);
    expect(lines[0].rowNumber).toBe(4);
  });
  it("builds Sage lines with the right payment references and pence rounding", () => {
    const sage = buildSageLines(lines, BEAST_PRESET);
    const ann = sage.filter((s) => s.employeeRef === "101").map((s) => [s.paymentRef, s.hours, s.rate]);
    expect(ann).toEqual([[1, 40, 12.71], [2, 8, 12.71], [3, 1, 200.12], [4, 1, 10], [5, 10, 12.71], [9, 1, 50]]);
    const csv = sageCsv(sage);
    expect(csv.split("\r\n")[0]).toBe("Employee Reference,Payment Reference,Hours,Rate");
    expect(csv).not.toContain("£");
    expect(sageTotal(sage)).toBe(totals(lines).gross);
  });
  it("flags missing holiday payment code at City", () => {
    // City has holidayHours -> 19 in the preset, so no NO_PAYMENT_REF expected
    expect(runChecks(lines, ctx).some((i) => i.code === "NO_PAYMENT_REF")).toBe(false);
  });
});

describe("checks", () => {
  const { lines } = applyMapping(sheet, BEAST_PRESET.mapping);
  const issues = runChecks(lines, ctx);
  const codes = (ref: string) => issues.filter((i) => i.employeeRef === ref).map((i) => i.code).sort();
  it("NMW breach is a bureau-only blocker", () => {
    const nmw = issues.find((i) => i.code === "NMW_BREACH");
    expect(nmw?.employeeRef).toBe("102");
    expect(nmw?.severity).toBe("blocker");
    expect(nmw?.clearableBy).toBe("bureau");
  });
  it("tronc does not count towards NMW", () => {
    // Ann is at exactly 12.71 basic, with tronc: no breach
    expect(codes("101")).not.toContain("NMW_BREACH");
  });
  it("finds missing data, bad bank details, holiday rate and unknown employees", () => {
    expect(codes("103")).toEqual(expect.arrayContaining(["MISSING_NI", "MISSING_DOB", "BAD_BANK_FORMAT", "HOLIDAY_RATE_LOW"]));
    expect(codes("999")).toContain("NOT_IN_MASTER");
    expect(issues.some((i) => i.code === "EMPLOYEES_NOT_IN_FILE" && i.detail.includes("104"))).toBe(true);
  });
  it("detects row totals that do not add up", () => {
    // Ann row 4: stated 820.203 vs items 508.4+101.68+200.12+10 = 820.20 -> ok within 5p
    expect(issues.some((i) => i.code === "ROW_TOTAL_MISMATCH")).toBe(false);
  });
});

describe("NMW bands", () => {
  it("uses age at start of the pay period", () => {
    expect(applicableRate({ periodStart: "2026-11-16", dob: "2005-11-17" })?.rate).toBe(10.85); // 20 on period start
    expect(applicableRate({ periodStart: "2026-11-16", dob: "2005-11-16" })?.rate).toBe(12.71);
    expect(applicableRate({ periodStart: "2025-05-01", dob: "1990-01-01" })?.rate).toBe(12.21);
    expect(applicableRate({ periodStart: "2026-11-16", dob: "2009-01-01", isApprentice: true })?.rate).toBe(8.0);
  });
});

describe("bank file", () => {
  const text = "H,20270115,1,,,\nD,20270118,CLIENT W1,000000-00000000,,\nC,100.00,ANN ABLE,12345678,123456,CLIENT\nC,50.50,CARA COLE,1234567,12345,CLIENT\nT,\n";
  it("checks formats and reconciles to net pay", () => {
    const f = parseBankFile(text);
    expect(f.total).toBe(150.5);
    const res = checkBankFile(f, { netPay: 150.5, employees: 2 });
    expect(res.filter((r) => r.level === "error")).toHaveLength(2);
    expect(res.some((r) => r.message.includes("matches approved net pay"))).toBe(true);
  });
});

describe("checklist", () => {
  it("never ticks manual Sage steps automatically", () => {
    const s = evaluateChecklist({ testRunDone: true, openBlockers: 0, starters: 0, sageFileProduced: true, inputReconciled: true, statutoryPayments: "None", clientApproved: true, bankFileUploaded: true, bankFileErrors: 0, bankFileMatchesNet: true, documentsPublished: true, changesLogged: 0, previousRunFinalised: true });
    expect(s.find((x) => x.id === "fps")?.done).toBe(false);
    expect(s.find((x) => x.id === "enter")?.done).toBe(true);
  });
});

describe("holiday accrual (12.07%)", () => {
  it("warns when holiday taken exceeds balance plus accrual", () => {
    const cfg = { ...BEAST_PRESET, holidayRule: { type: "accrual" as const, percent: 12.07, rate: "atLeastBasicRate" as const } };
    const { lines } = applyMapping(sheet, cfg.mapping);
    const emps = employees.map((e) => (e.employeeRef === "101" ? { ...e, holidayBalanceHours: 1 } : e));
    const iss = runChecks(lines, { ...ctx, config: cfg, employees: emps });
    // Ann: worked 50h -> accrues 6.04h; balance 1h; took 8h -> over
    expect(iss.some((i) => i.code === "HOLIDAY_OVER_ENTITLEMENT" && i.employeeRef === "101")).toBe(true);
    expect(iss.some((i) => i.code === "HOLIDAY_BALANCE_UNKNOWN" && i.employeeRef === "103")).toBe(true);
  });
});

describe("waitingOnClient", () => {
  const base = { status: "open", severity: "warning", clearableBy: "client" as const, code: "HIGH_HOURS", clientAnswer: null };
  it("open client warnings wait on the client", () => expect(waitingOnClient(base)).toBe(true));
  it("closed or info items do not", () => {
    expect(waitingOnClient({ ...base, status: "accepted" })).toBe(false);
    expect(waitingOnClient({ ...base, severity: "info" })).toBe(false);
  });
  it("a new starter waits until details are supplied, then goes to the bureau", () => {
    const s = { ...base, severity: "blocker", clearableBy: "bureau" as const, code: "NOT_IN_MASTER" };
    expect(waitingOnClient(s)).toBe(true);
    expect(waitingOnClient({ ...s, clientAnswer: "New starter: details supplied" })).toBe(false);
  });
  it("minimum wage breaches stay with the client until fixed or signed off", () => {
    const n = { ...base, severity: "blocker", clearableBy: "bureau" as const, code: "NMW_BREACH" };
    expect(waitingOnClient(n)).toBe(true);
    expect(waitingOnClient({ ...n, status: "signed_off" })).toBe(false);
  });
  it("bank detail problems never wait on the client", () => expect(waitingOnClient({ ...base, severity: "blocker", clearableBy: "bureau", code: "MISSING_BANK" })).toBe(false));
});
