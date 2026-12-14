import { describe, expect, it } from "vitest";
import { adjustmentActions, applyMapping, buildSageLines, readAdjustmentWorkbook, runChecks, sageTotal, totals, parseSageEmployeeDetails } from "../src/engine";
import type { ClientConfig, Employee } from "../src/engine";

// Synthetic data only, laid out like a monthly adjustment workbook.
const workbook = [
  { name: "aaa - Changes to Make", data: [[null, null, null, "Pensions - postponed"]] },
  { name: "Additions", data: [
    ["**All of these are non-taxable additions"],
    ["E'ee Ref'", "Forename", "Surname", "Parking", "Expenses", "Overtime", "Notes for our purposes only"],
    [100106, "Dan", "Dee", null, 1055.95, null, null],
    [608, "Ann", "Able", null, 57.75, null, "Mileage"],
    [102059, "Eve", "Ell", null, null, 384.5, "25 hours overtime"],
    [null, null, null, 0, 1113.7, 384.5, null],
  ] },
  { name: "Deductions", data: [
    ["**These are all Net Pay Deductions"],
    ["E'ee Ref'", "Forename", "Surname", "Pay Advance", "Uniform", "Vetting Costs", "Failure to Book", "Notes for our purposes only"],
    [102389, "Sid", "Sun", 220, null, null, null, "£200 Advance + £20.00 fee"],
    [102389, "Sid", "Sun", 220, null, null, null, "£200 Advance + £20.00 fee"],
    [102460, "Abe", "Bee", null, 95, 85, null, "Leavers"],
    [null, null, null, 440, 95, 85, 0, null],
    ["**These are all GROSS Pay Deductions -"],
    ["E'ee Ref'", "Forename", "Surname", null, null, null, null, "Notes for our purposes only"],
    ["100495", "Jim", "Mal", null, null, null, 3.18, "Failure to book on/off"],
  ] },
  { name: "New Starters", data: [["Personnel Ref", "Forename", "Surname", "Employment Start"], ["102483", "Al", "Kay", "2026-11-07"]] },
  { name: "Leavers", data: [["Employee Ref", "Forename", "Surname", "Work End Date", "P45 ?"], [102460, "Abe", "Bee", "2026-11-25", "Yes"], [100106, "Dan", "Dee", "2026-11-15", "Yes"]] },
  { name: "Change of Details", data: [
    ["Employee Ref", "Forename", "Surname", "Amendment", "Comments"],
    [102403, "Moe", "Ahm", "Opt out of Pension", "2026-11-06"],
    [102422, "Pat", "Rey", "Increase EMPLOYEE rate to 10%", "2026-11-10"],
    [101890, "Kay", "Ak", "Update Bank Details - SC 11-22-33 BA 12345678", "2026-12-01"],
    ["SPP", null, null, null, null],
  ] },
  { name: "Salaries", data: [["Employee Ref", "Forename", "Surname", "Salary", "PA"], [100106, "Dan", "Dee", 1000, 12000], [4, "Kim", "Vas", 4000, 48000]] },
];

const r = readAdjustmentWorkbook(workbook as any);

describe("adjustment sheet", () => {
  it("reads payments, with mileage told apart from expenses by the notes", () => {
    const pay = r.lines.filter((l) => l.extra?.kind === "payment").map((l) => [l.employeeRef, l.extra!.label, l.extra!.amount]);
    expect(pay).toEqual([["100106", "Expenses", 1055.95], ["608", "Mileage", 57.75], ["102059", "Overtime", 384.5], ["100106", "Salary", 1000], ["4", "Salary", 4000]]);
  });
  it("reads deductions in both sections, borrowing headings, and knows which lower minimum wage pay", () => {
    const ded = r.lines.filter((l) => l.extra?.kind === "deduction").map((l) => [l.employeeRef, l.extra!.label, l.extra!.amount, l.extra!.reducesNmw, !!l.extra!.beforeTax]);
    expect(ded).toEqual([
      ["102389", "Pay Advance", 220, false, false], ["102389", "Pay Advance", 220, false, false],
      ["102460", "Uniform", 95, true, false], ["102460", "Vetting Costs", 85, true, false],
      ["100495", "Failure to Book", 3.18, true, true],
    ]);
  });
  it("flags a deduction typed twice", () => {
    expect(r.issues.map((i) => i.code)).toEqual(["DUPLICATE_ADJUSTMENT"]);
  });
  it("turns leavers, starters and changes into things for the bureau to do", () => {
    const acts = adjustmentActions(r, { periodStart: "2026-11-01", periodEnd: "2026-11-30", startDates: new Map([["102483", "2026-11-01"]]) });
    expect(acts.map((a) => a.code)).toEqual(["LEAVER", "LEAVER", "SALARY_PART_PERIOD", "STARTER_DATE_DIFFERS", "PENSION_OPT_OUT", "PENSION_RATE_CHANGE", "BANK_CHANGE_REQUESTED"]);
    expect(acts.find((a) => a.code === "BANK_CHANGE_REQUESTED")!.severity).toBe("blocker");
  });
});

describe("adjustments in the payroll", () => {
  const shifts = [["Pay Code", "Employee Name", "Pay Level", "Rate", "Hours"], ["102460", "Abe Bee", "Day Guard", 12.71, 77], ["100495", "Jim Mal", "Day Guard", 12.71, 168], ["000608", "Ann Able", "Night Guard", 14, 10]];
  const config: ClientConfig = {
    clientName: "x", payFrequency: "monthly", maxHoursPerPeriod: 300, holidayRule: { type: "notChecked" },
    mapping: { columns: { employeeRef: "Pay Code", fullName: "Employee Name", payType: "Pay Level", basicRate: "Rate", basicHours: "Hours" }, siteRules: [], defaultSite: "Main" },
    paymentRefs: { "Day Guard": { basicHours: 20 }, "Night Guard": { basicHours: 21 } },
    adjustments: { paymentCodes: { Salary: 1, Expenses: 30, Mileage: 31 }, deductionCodes: { "pay advance": 5, Uniform: 6, "Vetting Costs": 7, "Failure to Book": 8 } },
  };
  const lines = [...applyMapping(shifts, config.mapping).lines, ...r.lines];
  it("adds payments to gross, keeps deductions apart, and puts deductions in their own Sage lines", () => {
    const t = totals(lines);
    expect(t.deductions).toBe(623.18);
    const sage = buildSageLines(lines, config);
    expect(sage.filter((l) => l.deduction).map((l) => [l.employeeRef, l.paymentRef, l.rate])).toEqual([["100495", 8, 3.18], ["102389", 5, 440], ["102460", 6, 95], ["102460", 7, 85]]);
    expect(sageTotal(sage)).toBe(t.gross - 384.5); // overtime has no code yet
  });
  it("flags a missing code once, and minimum wage after job-connected deductions", () => {
    const emps: Employee[] = ["102460", "100495", "608", "100106", "102059", "4", "102389"].map((employeeRef) => ({ employeeRef, forename: "A", surname: "B", dateOfBirth: "1990-01-01", niNumber: "AB123456C", sortCode: "112233", accountNumber: "12345678" }));
    const out = runChecks(lines, { config, employees: emps, periodStart: "2026-11-01", periodEnd: "2026-11-30" });
    expect(out.filter((i) => i.code === "NO_PAYMENT_REF").map((i) => i.title)).toEqual(['No Sage payment code for "Overtime"']);
    expect(out.filter((i) => i.code === "NMW_BREACH").map((i) => i.employeeRef).sort()).toEqual(["100495", "102460"]);
  });
  it("uses Sage's own employee reference when the client's Sage needs it", () => {
    const sage = buildSageLines(lines, { ...config, sageEmployeeRef: "sageReference" }, [{ employeeRef: "000608", forename: "A", surname: "B", sageRef: "5" }]);
    expect(sage.some((l) => l.employeeRef === "5" && l.paymentRef === 21)).toBe(true);
    expect(sage.some((l) => l.employeeRef === "MISSING-102460")).toBe(true);
  });
});

describe("Sage employee report with works numbers", () => {
  it("keeps the works number as the employee number and Sage's reference for the import", () => {
    const sheet = [["Employee Reference", "Works Number", "Employee Name", "Date of Birth", "NI Number"], [17, "100404", "Mo Gul", "1980-01-01", "AB123456C"], [18, "", "No Works", "1980-01-01", "AB123456D"]];
    const out = parseSageEmployeeDetails(sheet as any);
    expect(out.map((e) => [e.employeeRef, e.sageRef])).toEqual([["100404", "17"], ["18", undefined]]);
  });
});

describe("minimum wage explanation", () => {
  it("says which deductions count, the rate left, the shortfall, the age assumption and the most that can be taken", () => {
    const sheet = [["Pay Code", "Employee Name", "Rate", "Hours"], ["102460", "Abe Bee", 13.19, 77]];
    const config: ClientConfig = { clientName: "x", payFrequency: "monthly", maxHoursPerPeriod: 300, holidayRule: { type: "notChecked" },
      mapping: { columns: { employeeRef: "Pay Code", fullName: "Employee Name", basicRate: "Rate", basicHours: "Hours" }, siteRules: [], defaultSite: "Main" },
      paymentRefs: { Main: { basicHours: 1 } }, adjustments: { paymentCodes: {}, deductionCodes: { Uniform: 1, "Vetting Costs": 2, "Pay Advance": 3 } } };
    const extra = readAdjustmentWorkbook([{ name: "Deductions", data: [["E'ee Ref'", "Forename", "Surname", "Pay Advance", "Uniform", "Vetting Costs"], [102460, "Abe", "Bee", 50, 95, 85]] }] as any).lines;
    const out = runChecks([...applyMapping(sheet, config.mapping).lines, ...extra], { config, employees: [{ employeeRef: "102460", forename: "Abe", surname: "Bee", niNumber: "AB123456C", sortCode: "112233", accountNumber: "12345678" }], periodStart: "2026-11-01", periodEnd: "2026-11-30" });
    const i = out.find((x) => x.code === "NMW_BREACH")!;
    expect(i.title).toBe("Below minimum wage after deductions: 102460 (Abe Bee)");
    expect(i.detail).toContain("Uniform £95.00, Vetting Costs £85.00");
    expect(i.detail).toContain("assumed they're 21 or over");
    expect(i.detail).toContain("Short by £143.04"); // 77 x 12.71 = 978.67, less 835.63 left
    expect(i.detail).toContain("take no more than £36.96");
    expect(i.detail).toContain("Pay advances (£50.00)");
  });
});
