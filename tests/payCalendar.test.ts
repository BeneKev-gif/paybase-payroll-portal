import { describe, expect, it } from "vitest";
import { calendarProblem, nthPeriod, periodsToOpen, taxMonth, taxWeek, type PayCalendar } from "../src/lib/engine";

const cal = (c: Partial<PayCalendar>): PayCalendar => ({ firstPeriodStart: "", firstPeriodEnd: "", firstPayDate: "", setAt: "2026-12-01T10:00:00Z", setBy: "Sam", ...c });

describe("pay calendar", () => {
  it("numbers pay dates in HMRC tax weeks and months", () => {
    expect(taxWeek("2026-12-04")).toBe(35); // Beast's WK35, paid 4 Dec
    expect(taxWeek("2026-04-06")).toBe(1);
    expect(taxWeek("2027-04-04")).toBe(52);
    expect(taxWeek("2027-04-05")).toBe(53); // HMRC week 53: the extra day at the end of the tax year
    expect(taxMonth("2026-12-04")).toBe(8);
    expect(taxMonth("2026-12-31")).toBe(9);
    expect(taxMonth("2027-04-05")).toBe(12);
    expect(taxMonth("2026-04-06")).toBe(1);
  });

  it("steps fortnightly periods by 14 days", () => {
    const c = cal({ firstPeriodStart: "2026-11-16", firstPeriodEnd: "2026-11-29", firstPayDate: "2026-12-04" });
    expect(nthPeriod("fortnightly", c, 1)).toMatchObject({ periodStart: "2026-11-30", periodEnd: "2026-12-13", payDate: "2026-12-18", label: "Wk 37 (paid 18 Dec)" });
  });

  it("keeps monthly periods to the month end and moves weekend pay days to the Friday before", () => {
    const c = cal({ firstPeriodStart: "2026-12-01", firstPeriodEnd: "2026-12-31", firstPayDate: "2026-12-31" });
    const feb = nthPeriod("monthly", c, 2);
    expect(feb).toMatchObject({ periodStart: "2027-02-01", periodEnd: "2027-02-28", payDate: "2027-02-26" }); // 28 Feb 2027 is a Sunday
    expect(nthPeriod("monthly", c, 3)).toMatchObject({ periodEnd: "2027-03-31", payDate: "2027-03-31" });
    const c25 = cal({ firstPeriodStart: "2026-12-01", firstPeriodEnd: "2026-12-31", firstPayDate: "2026-12-25" });
    expect(nthPeriod("monthly", c25, 1).payDate).toBe("2027-01-25");
  });

  it("always keeps the next payroll open, and opens nothing paid before the calendar was set", () => {
    const c = cal({ firstPeriodStart: "2026-11-23", firstPeriodEnd: "2026-11-29", firstPayDate: "2026-12-04", setAt: "2026-12-01T09:00:00Z" });
    // Set on 1 Dec, looked at on 1 Dec: the payroll paid 4 Dec opens.
    expect(periodsToOpen("weekly", c, [], "2026-12-01").map((p) => p.payDate)).toEqual(["2026-12-04"]);
    // Already open: nothing more until that pay day has passed.
    expect(periodsToOpen("weekly", c, [{ periodStart: "2026-11-23", periodEnd: "2026-11-29", payDate: "2026-12-04" }], "2026-12-04")).toEqual([]);
    expect(periodsToOpen("weekly", c, [{ periodStart: "2026-11-23", periodEnd: "2026-11-29", payDate: "2026-12-04" }], "2026-12-05").map((p) => p.payDate)).toEqual(["2026-12-11"]);
    // Nobody looked for three weeks: the missed ones open too.
    expect(periodsToOpen("weekly", c, [{ periodStart: "2026-11-23", periodEnd: "2026-11-29", payDate: "2026-12-04" }], "2026-12-20").map((p) => p.payDate)).toEqual(["2026-12-11", "2026-12-18", "2026-12-24"]); // Christmas Day pay moves to the 24th
    // A payroll staff opened by hand for the same period isn't opened twice.
    expect(periodsToOpen("weekly", c, [{ periodStart: "2026-11-23", periodEnd: "2026-11-29", payDate: "2026-12-03" }], "2026-12-01")).toEqual([]);
    // Nor one that overlaps a hand-opened payroll on a different cycle.
    expect(periodsToOpen("weekly", c, [{ periodStart: "2026-11-20", periodEnd: "2026-11-26", payDate: "2026-12-01" }], "2026-12-01")).toEqual([]);
    // A first pay date in the past: the first payroll from today on opens, not the old ones.
    const old = cal({ firstPeriodStart: "2026-10-05", firstPeriodEnd: "2026-10-11", firstPayDate: "2026-10-16", setAt: "2026-12-01T09:00:00Z" });
    expect(periodsToOpen("weekly", old, [], "2026-12-01").map((p) => p.payDate)).toEqual(["2026-12-04"]);
  });

  it("checks the period length against the frequency", () => {
    expect(calendarProblem("weekly", { firstPeriodStart: "2026-11-23", firstPeriodEnd: "2026-11-29", firstPayDate: "2026-12-04" })).toBeNull();
    expect(calendarProblem("weekly", { firstPeriodStart: "2026-11-23", firstPeriodEnd: "2026-11-30", firstPayDate: "2026-12-04" })).toMatch(/7 days/);
    expect(calendarProblem("monthly", { firstPeriodStart: "2026-12-01", firstPeriodEnd: "2026-12-31", firstPayDate: "2026-12-31" })).toBeNull();
  });
});

describe("next payroll after approval", () => {
  it("opens the following payroll once the next one is approved or closed", () => {
    const c = { firstPeriodStart: "2026-11-23", firstPeriodEnd: "2026-11-29", firstPayDate: "2026-12-04", setAt: "2026-12-01T09:00:00Z", setBy: "t" };
    const wk = { periodStart: "2026-11-23", periodEnd: "2026-11-29", payDate: "2026-12-04" };
    expect(periodsToOpen("weekly", c, [wk], "2026-12-02")).toEqual([]);
    expect(periodsToOpen("weekly", c, [{ ...wk, done: true }], "2026-12-02").map((p) => p.payDate)).toEqual(["2026-12-11"]);
  });
});
