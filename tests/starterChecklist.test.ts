import { describe, expect, it } from "vitest";
import { readStarterChecklist, ukDateToIso, type PdfField, type PdfText } from "@/lib/engine/starterChecklist";

// Made-up people only. Two layouts: one with named text boxes (agency copy) and one with generic names (another client's form).
const T = (page: number, x: number, y: number, str: string): PdfText => ({ page, x, y, str, width: str.length * 5 });
const box = (page: number, x: number, y: number, on: boolean, name = "CustomField"): PdfField => ({ page, name, value: on ? "Yes" : "Off", rect: [x, y, x + 12, y + 12], checkbox: true });
const tx = (page: number, name: string, y: number, value: string, x = 185): PdfField => ({ page, name, value, rect: [x, y - 7, 558, y + 13], checkbox: false });

function agency(o: { statement?: string[]; q9?: "yes" | "no" | "both" | null; plans?: number[]; decl?: boolean; dob?: string; ni?: string } = {}) {
  const st = o.statement ?? ["C"], plans = o.plans ?? [];
  const text = [
    T(1, 237, 723, "Starter Checklist"), T(1, 63, 473, "Last name"), T(1, 63, 451, "First names"), T(1, 206, 427, "Male"), T(1, 249, 427, "Female"),
    T(1, 63, 407, "Date of birth"), T(1, 63, 363, "Home address"), T(1, 189, 340, "Postcode"), T(1, 365, 340, "Country"),
    T(1, 63, 322, "National Insurance"), T(1, 63, 309, "number"), T(1, 63, 291, "Employment start date"),
    T(1, 60, 86, "Statement A applies to me"), T(1, 235, 86, "Statement B applies to me"), T(1, 410, 86, "Statement C applies to me"),
    T(2, 63, 630, "If"), T(2, 72, 630, "No"), T(2, 85, 630, ", tick this box and go to question 10"),
    T(2, 63, 606, "If"), T(2, 72, 606, "Yes"), T(2, 88, 606, ", tick this box and go straight to the Declaration"),
    T(2, 85, 556, "Plan 1"), T(2, 149, 556, "Plan 2"), T(2, 213, 556, "Plan 4"), T(2, 279, 556, "Postgraduate Loan (England and Wales only)"),
    T(2, 91, 248, "I confirm that the information I’ve given on this form is correct."), T(2, 42, 224, "Full name"), T(2, 410, 224, "Date"),
  ];
  const fields = [
    tx(1, "Last name", 473, "Testperson"), tx(1, "First names", 451, "Alex Sam"), tx(1, "Male FemaleDate of birth", 407, o.dob ?? "03-02-1990"),
    tx(1, "Male FemaleHome address", 385, "1 Example Street"), tx(1, "Male FemaleHome address_2", 363, "Testtown"),
    tx(1, "Postcode", 340, "ZZ1 1ZZ"), tx(1, "Country", 340, "United Kingdom"), tx(1, "National Insurance number", 315, o.ni ?? "AB 12 34 56 C"),
    tx(1, "Employment start date", 291, "01-12-2026"),
    box(1, 191, 428, false), box(1, 236, 427, true),
    box(1, 43, 86, st.includes("A")), box(1, 218, 86, st.includes("B")), box(1, 393, 86, st.includes("C")),
    box(2, 44, 631, o.q9 === "no" || o.q9 === "both"), box(2, 44, 606, o.q9 === undefined || o.q9 === "yes" || o.q9 === "both"),
    box(2, 69, 557, plans.includes(1)), box(2, 131, 556, plans.includes(2)), box(2, 195, 556, plans.includes(4)), box(2, 259, 555, false),
    box(2, 78, 247, o.decl ?? true),
    tx(2, "Full name", 224, "Alex Sam Testperson", 108), tx(2, "Date", 224, "28/11/2026", 456),
  ];
  return readStarterChecklist(fields, text);
}

describe("starter checklist reader", () => {
  it("reads a filled-in agency checklist", () => {
    const r = agency();
    expect(r).toMatchObject({
      surname: "Testperson", forenames: "Alex Sam", gender: "Female", dateOfBirth: "1990-02-03", address: ["1 Example Street", "Testtown"],
      postcode: "ZZ1 1ZZ", niNumber: "AB123456C", startDate: "2026-12-01", statement: "C", studentLoanExempt: true, loanPlans: [],
      declarationTicked: true, declarationName: "Alex Sam Testperson", declarationDate: "2026-11-28",
    });
    expect(r.warnings).toEqual([]);
  });
  it("reads student loan plans when they answer No", () => {
    const r = agency({ statement: ["B"], q9: "no", plans: [2, 4] });
    expect(r.statement).toBe("B");
    expect(r.studentLoanExempt).toBe(false);
    expect(r.loanPlans).toEqual(["Plan 2", "Plan 4"]);
    expect(r.warnings).toEqual([]);
  });
  it("flags anything a person must check", () => {
    expect(agency({ statement: [] }).warnings.join()).toMatch(/No statement/);
    expect(agency({ statement: ["A", "C"] }).warnings.join()).toMatch(/More than one statement/);
    expect(agency({ q9: "no" }).warnings.join()).toMatch(/no loan plan/);
    expect(agency({ q9: "both" }).warnings.join()).toMatch(/Both Yes and No/);
    expect(agency({ q9: null }).warnings.join()).toMatch(/isn't answered/);
    expect(agency({ decl: false }).warnings.join()).toMatch(/declaration box isn't ticked/);
    expect(agency({ ni: "AB123" }).warnings.join()).toMatch(/NI number/);
    expect(agency({ dob: "31-02-1990" }).warnings.join()).toMatch(/Date of birth/);
    expect(agency({ dob: "01-01-2015" }).warnings.join()).toMatch(/under-16s/);
  });
  it("reads a different client's layout with meaningless field names", () => {
    const text = [
      T(1, 40, 700, "Surname"), T(1, 40, 680, "Forename(s)"), T(1, 40, 660, "DOB"), T(1, 40, 640, "Your National Insurance number"),
      T(1, 40, 620, "Date you start"), T(1, 60, 500, "Statement A"), T(1, 60, 480, "Statement B"), T(1, 60, 460, "Statement C"),
      T(1, 60, 300, "I confirm the information I've given is correct"),
    ];
    const f = (n: number, y: number, v: string): PdfField => ({ page: 1, name: `Text${n}`, value: v, rect: [250, y - 5, 500, y + 12], checkbox: false });
    const fields = [f(1, 700, "Example"), f(2, 680, "Jo"), f(3, 660, "1990-06-15"), f(4, 640, "ab123456d"), f(5, 620, "1/12/26"),
      box(1, 44, 500, false, "Check Box1"), box(1, 44, 480, true, "Check Box2"), box(1, 44, 460, false, "Check Box3"), box(1, 44, 300, true, "Check Box4")];
    const r = readStarterChecklist(fields, text);
    expect(r).toMatchObject({ surname: "Example", forenames: "Jo", dateOfBirth: "1990-06-15", niNumber: "AB123456D", startDate: "2026-12-01", statement: "B", declarationTicked: true });
    expect(r.warnings).toEqual([]); // no student loan boxes on this one-page form and no gender boxes: nothing to warn about there
  });
  it("reads UK dates day first", () => {
    expect(ukDateToIso("05/01/1995")).toBe("1995-01-05");
    expect(ukDateToIso("5.1.95")).toBe("1995-01-05");
    expect(ukDateToIso("13/13/2020")).toBeNull();
  });
});

describe("starter checklist PDF (made-up fixture, a different layout again)", () => {
  it("reads the fillable PDF end to end", async () => {
    const fs = await import("node:fs");
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const { extractFormAndText } = await import("@/components/starterPdf");
    const data = new Uint8Array(fs.readFileSync(new URL("./fixtures/demo-starter-checklist.pdf", import.meta.url)));
    const doc = await getDocument({ data, verbosity: 0 }).promise;
    const { fields, text } = await extractFormAndText(doc as any);
    const r = readStarterChecklist(fields, text);
    expect(r).toMatchObject({
      surname: "Example", forenames: "Jamie Lee", gender: "Female", dateOfBirth: "1998-03-14", address: ["12 Sample Road", "Testford"], postcode: "ZZ9 9ZZ",
      niNumber: "AB123456C", startDate: "2027-01-05", statement: "B", studentLoanExempt: false, loanPlans: ["Plan 2"], declarationTicked: true, declarationDate: "2027-01-02",
    });
    expect(r.warnings).toEqual([]);
  });
});

describe("missing employee info", async () => {
  const { missingEmployeeInfo, taxYearStart } = await import("@/lib/engine/employeeInfo");
  it("knows the tax year", () => {
    expect(taxYearStart("2026-12-10")).toBe("2026-04-06");
    expect(taxYearStart("2027-04-05")).toBe("2026-04-06");
    expect(taxYearStart("2027-04-06")).toBe("2027-04-06");
  });
  it("lists what's missing, with NI as optional", () => {
    const m = missingEmployeeInfo({ startDate: "2026-11-01", details: {} }, "2026-12-10");
    expect(m.map((x) => x.field)).toEqual(["dateOfBirth", "gender", "address", "starterStatement", "bank", "niNumber"]);
    expect(m.find((x) => x.field === "niNumber")?.optional).toBe(true);
  });
  it("doesn't ask long-standing staff for a starter statement, or leavers for anything", () => {
    const full = { dateOfBirth: "1990-01-01", niNumber: "AB123456C", sortCode: "200000", accountNumber: "12345678", startDate: "2020-01-01", details: { gender: "Male", address: "1 Road", postcode: "ZZ1 1ZZ" } };
    expect(missingEmployeeInfo(full, "2026-12-10")).toEqual([]);
    expect(missingEmployeeInfo({ leaveDate: "2026-01-01" }, "2026-12-10")).toEqual([]);
  });
});

describe("starters from a spreadsheet", async () => {
  const { matchStarterColumns, rowToStarter, savedColumns } = await import("@/lib/engine/starterSheet");
  const headers = ["Emp No", "First Name", "Surname", "DOB", "NI Number", "Start Date", "Gender", "Address", "Town", "Postcode", "Starter Statement", "Student Loan", "Sort Code", "Account Number"];
  it("matches columns by heading and reads a row", () => {
    const m = matchStarterColumns(headers);
    const r = rowToStarter(["301", "Jamie", "Example", "14/03/1998", "ab 12 34 56 c", 46392, "F", "12 Sample Road", "Testford", "zz9 9zz", "B", "Plan 2", "200000", "1234567"], m);
    expect(r.values).toEqual({ employeeRef: "301", forename: "Jamie", surname: "Example", dateOfBirth: "1998-03-14", niNumber: "AB123456C", startDate: "2027-01-05", sortCode: "200000", accountNumber: "01234567" });
    expect(r.checklist).toMatchObject({ gender: "Female", address: ["12 Sample Road", "Testford"], postcode: "ZZ9 9ZZ", statement: "B", studentLoanExempt: false, loanPlans: ["Plan 2"] });
    expect(r.checklist.warnings).toEqual([]);
  });
  it("uses saved headings first, and handles the Beast-style 'Employee Name' + 'Surname' layout", () => {
    const hs = ["Employee No:", "Employee Name:", "Surname:", "Birthday"];
    const m = matchStarterColumns(hs, { dateOfBirth: "Birthday" });
    const r = rowToStarter(["7", "Alex", "Morgan", "01/02/1990"], m);
    expect(r.values).toMatchObject({ employeeRef: "7", forename: "Alex", surname: "Morgan", dateOfBirth: "1990-02-01" });
    expect(savedColumns(hs, m)).toMatchObject({ dateOfBirth: "Birthday" });
  });
  it("flags doubtful values", () => {
    const m = matchStarterColumns(headers);
    const w = rowToStarter(["302", "Robin", "Sample", "31/02/1990", "XX", "", "other", "", "", "", "D", "maybe", "", ""], m).checklist.warnings.join(" | ");
    expect(w).toMatch(/Date of birth/); expect(w).toMatch(/NI number/); expect(w).toMatch(/Gender/); expect(w).toMatch(/A, B or C/); expect(w).toMatch(/Student loan/);
  });
});

describe("48-hour cut-off", async () => {
  const { cutoffAt, missedRun } = await import("@/lib/engine/employeeInfo");
  it("is 48 working hours before pay day", () => {
    expect(cutoffAt("2026-12-18").toISOString()).toBe("2026-12-16T00:00:00.000Z"); // Friday pay: due by end of Tuesday
    expect(cutoffAt("2026-12-21").toISOString()).toBe("2026-12-17T00:00:00.000Z"); // Monday pay: due by end of Wednesday
    expect(cutoffAt("2026-12-22").toISOString()).toBe("2026-12-18T00:00:00.000Z"); // Tuesday pay: due by end of Thursday
  });
  it("counts from UK midnight in summer time", () => expect(cutoffAt("2027-07-09").toISOString()).toBe("2027-07-06T23:00:00.000Z"));
  it("finds the payroll a change made now would miss", () => {
    const runs = [{ payDate: "2026-12-18", status: "processing" }, { payDate: "2027-01-01", status: "awaiting_data" }];
    expect(missedRun(runs, new Date("2026-12-15T23:00:00Z"))).toBeNull();
    expect(missedRun(runs, new Date("2026-12-16T09:00:00Z"))?.payDate).toBe("2026-12-18");
    expect(missedRun([{ payDate: "2026-12-18", status: "completed" }], new Date("2026-12-17T09:00:00Z"))).toBeNull();
  });
});

describe("Sage Payment Summary Part 1 with 'Works Number' (weekly client layout)", async () => {
  const { parsePaymentSummaryPart1 } = await import("@/lib/engine/sageReports");
  it("reads it the same as E'ee Ref", () => {
    const sheet = [[null, "Works\nNumber", "Employee\nName", "Total\nGross\n", "Taxable\nGross", "Student\nLoan", "PAYE", "Employee\nNIC", "Employee\nPension*", "SSP", "Net\nPay"],
      [null, "17", "Made Up", 939.49, 939.49, 32, 187.8, 55.8, 32.78, 0, 631.11]];
    expect(parsePaymentSummaryPart1(sheet as any)).toEqual([{ employeeRef: "17", name: "Made Up", gross: 939.49, paye: 187.8, employeeNic: 55.8, employeePension: 32.78, studentLoan: 32, ssp: 0, net: 631.11 }]);
  });
});
