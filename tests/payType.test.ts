import { describe, expect, it } from "vitest";
import { applyMapping, buildSageLines, canonicalRef, round2, runChecks, suggestColumns, totals, sageTotal } from "../src/engine";
import type { ClientConfig } from "../src/engine";

// Synthetic data only, in the layout of a shift-system export: one row per shift, pay type in its own column.
const header = ["Pay Run", "Branch", "Employee Name", "Pay Code", "Date and Time", "Site", "Pay Level", "Hours Type", "Rate", "Hours", "Total"];
const sheet = [
  header,
  [1, "Active", "Ann Able", "000608", "04/11/2026: 19:00", "AAA001", "Night Guard", "Basic", 14, 10.75, 150.5],
  [1, "Active", "Ann Able", "000608", "05/11/2026: 05:45", "HQ", "Night Controller", "Basic", 14, 0.25, 3.5],
  [1, "Active", "Ann Able", "000608", "06/11/2026: 19:00", "AAA001", "Night Guard", "Basic", 14, 10.75, 150.5],
  [1, "Active", "Bob Brown", "100925", "01/11/2026: 07:00", "BBB001", "Day Guard", "Basic", 14.27, 142.5, 2033.48],
  [1, "Active", "Bob Brown", "100925", "02/11/2026: 07:00", "BBB001", "A and E Day Guard (Ambo Wait)", "Basic", 13, 8, 104],
  [1, "Active", "Bob Brown", "100925", "03/11/2026: 07:00", "BBB001", "A and E Day Guard (Ambo Door)", "Basic", 13, 4, 52],
  [1, "Active", "Bob Brown", "100925", "22/11/2026: 00:00", "", "Holiday", "Holiday Pay", 14.27, 72, 1027.44],
];
const config: ClientConfig = {
  clientName: "Shift client", payFrequency: "monthly", maxHoursPerPeriod: 200, holidayRule: { type: "notChecked" },
  mapping: { columns: { employeeRef: "Pay Code", fullName: "Employee Name", payType: "Pay Level", basicHours: "Hours", basicRate: "Rate", total: "Total" }, siteRules: [], defaultSite: "Main" },
  paymentRefs: {
    "Night Guard": { basicHours: 21 }, "Night Controller": { basicHours: 22 }, "Day Guard": { basicHours: 20 },
    "A and E Day Guard (Ambo Wait)": { basicHours: 23 }, "A and E Day Guard (Ambo Door)": { basicHours: 23 }, Holiday: { holidayHours: 2 },
  },
};

describe("pay type column", () => {
  it("finds the employee number and pay type columns by themselves", () => {
    const s = suggestColumns(header);
    expect(s.employeeRef).toBe("Pay Code");
    expect(s.payType).toBe("Pay Level");
  });
  const { lines, issues } = applyMapping(sheet, config.mapping);
  it("uses the pay type for the Sage code, drops leading zeros and treats holiday rows as holiday", () => {
    expect(issues).toHaveLength(0);
    expect(lines[0].employeeRef).toBe("608");
    expect(lines.map((l) => l.site)).toContain("A and E Day Guard (Ambo Wait)");
    const hol = lines[lines.length - 1];
    expect([hol.basicHours, hol.holidayHours, hol.holidayRate]).toEqual([0, 72, 14.27]);
  });
  it("builds one Sage line per person, code and rate, rounding halves up like Sage", () => {
    const sage = buildSageLines(lines, config);
    expect(sage.map((l) => [l.employeeRef, l.paymentRef, l.hours, l.rate])).toEqual([
      ["608", 21, 21.5, 14], ["608", 22, 0.25, 14],
      ["100925", 2, 72, 14.27], ["100925", 20, 142.5, 14.27], ["100925", 23, 12, 13],
    ]);
    // 142.5 x 14.27 = 2033.475: Sage pays 2033.48.
    expect(totals(lines).gross).toBe(sageTotal(sage));
    expect(totals(lines).holidayPay).toBe(1027.44);
  });
  it("does not count holiday as hours worked", () => {
    const emps = [{ employeeRef: "000608", forename: "Ann", surname: "Able" }, { employeeRef: "100925", forename: "Bob", surname: "Brown" }];
    const out = runChecks(lines, { config, employees: emps, periodStart: "2026-11-01", periodEnd: "2026-11-30" });
    expect(out.find((i) => i.code === "NOT_IN_MASTER")).toBeUndefined();
    expect(out.find((i) => i.code === "HIGH_HOURS")).toBeUndefined(); // 154.5 worked + 72 holiday
  });
  it("asks for the employee number column rather than reading nothing", () => {
    const r = applyMapping(sheet, { ...config.mapping, columns: { ...config.mapping.columns, employeeRef: undefined } });
    expect(r.issues[0].title).toMatch(/employee number/);
  });
});

describe("helpers", () => {
  it("rounds pence the way Sage does", () => {
    expect(round2(142.5 * 14.27)).toBe(2033.48);
    expect(round2(18.83 * 14.5)).toBe(273.04);
    expect(round2(-2.675)).toBe(-2.68);
    expect(round2(0.1 + 0.2)).toBe(0.3);
  });
  it("treats 608 and 000608 as one number", () => {
    expect(canonicalRef("000608")).toBe("608");
    expect(canonicalRef(" 0 ")).toBe("0");
    expect(canonicalRef("A0012")).toBe("A0012");
  });
});
