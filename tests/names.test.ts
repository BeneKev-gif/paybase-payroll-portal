import { describe, expect, it } from "vitest";
import { splitName } from "../src/engine/names";
import { applyMapping, suggestColumns } from "../src/engine/mapping";
import { matchStarterColumns, rowToStarter } from "../src/engine/starterSheet";

describe("one full-name column", () => {
  it("splits names", () => {
    expect(splitName("Jamie Example")).toMatchObject({ forename: "Jamie", surname: "Example", unsure: false });
    expect(splitName("Example, Jamie Lee")).toMatchObject({ forename: "Jamie Lee", surname: "Example", unsure: false });
    expect(splitName("Jamie Lee Example")).toMatchObject({ forename: "Jamie Lee", surname: "Example", unsure: true });
    expect(splitName("Maria de la Cruz")).toMatchObject({ forename: "Maria", surname: "de la Cruz" });
    expect(splitName("  Robin   Sample ")).toMatchObject({ forename: "Robin", surname: "Sample" });
  });
  it("guesses a lone name column as the full name, never one column for two fields", () => {
    const h = ["Candidate ID", "Candidate", "Hours", "Rate"];
    const s = suggestColumns(h);
    expect(s).toMatchObject({ employeeRef: "Candidate ID", fullName: "Candidate" });
    expect(s.forename).toBeUndefined();
    const m = matchStarterColumns(h, { employeeRef: "Candidate ID", forename: "Candidate", surname: "Candidate" });
    expect(m).toEqual({ employeeRef: 0, fullName: 1 });
    expect(rowToStarter(["C1", "Example, Jamie", 10, 12.71], m).values).toMatchObject({ employeeRef: "C1", forename: "Jamie", surname: "Example" });
  });
  it("hours file: full name, or first and last pointed at the same column", () => {
    const sheet = [["Candidate ID", "Candidate", "Hours", "Rate"], ["C1", "Jamie Example", 10, 12.71]];
    const base = { siteRules: [], defaultSite: "Main" };
    for (const columns of [{ employeeRef: "Candidate ID", fullName: "Candidate", basicHours: "Hours", basicRate: "Rate" }, { employeeRef: "Candidate ID", forename: "Candidate", surname: "Candidate", basicHours: "Hours", basicRate: "Rate" }]) {
      const l = applyMapping(sheet, { ...base, columns } as any).lines[0];
      expect([l.forename, l.surname]).toEqual(["Jamie", "Example"]);
    }
  });
});

describe("holiday pay as an amount", () => {
  it("adds it to gross, uses the last of two TOTAL columns, and goes to Sage on the holiday code", async () => {
    const { totals } = await import("../src/engine/checks");
    const { buildSageLines } = await import("../src/engine/sage");
    const sheet = [["Candidate ID", "Candidate", "Total Hours", "Hourly Rate (£)", "TOTAL (£)", "Holiday Pay (£)", "TOTAL (£)"], ["4339", "Jamie Example", 12, 26.96, 323.52, 39, 362.52]];
    const s = suggestColumns(sheet[0] as string[]);
    expect(s).toMatchObject({ basicHours: "Total Hours", basicRate: "Hourly Rate (£)", holidayPay: "Holiday Pay (£)" });
    const m = applyMapping(sheet, { columns: s, siteRules: [], defaultSite: "Main" } as any);
    expect(m.lines[0].total).toBe(362.52);
    expect(totals(m.lines).gross).toBe(362.52);
    const sage = buildSageLines(m.lines, { paymentRefs: { Main: { basicHours: 1, holidayHours: 2 } } } as any);
    expect(sage.map((x) => [x.paymentRef, x.hours, x.rate])).toEqual([[1, 12, 26.96], [2, 1, 39]]);
  });
});
