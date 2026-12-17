import { describe, expect, it } from "vitest";
import { calendarProblem, nthPeriod, workingDayOnOrBefore, workingDaysBefore } from "@/lib/engine";
import { cutoffDay } from "@/lib/engine/employeeInfo";

const cal = (c: { firstPeriodStart: string; firstPeriodEnd: string; firstPayDate: string }) => ({ ...c, setAt: "2026-12-01T00:00:00Z", setBy: "test" });

describe("bank holidays", () => {
  it("moves a pay day off a weekend or bank holiday to the working day before", () => {
    expect(workingDayOnOrBefore("2027-01-01")).toBe("2026-12-31"); // New Year's Day
    expect(workingDayOnOrBefore("2026-12-28")).toBe("2026-12-24"); // Boxing Day substitute, then Christmas, then the weekend
    expect(workingDayOnOrBefore("2026-12-23")).toBe("2026-12-23");
    // Beast: fortnightly, paid 4 Dec; the payroll two weeks on would be 1 Jan.
    const beast = cal({ firstPeriodStart: "2026-11-30", firstPeriodEnd: "2026-12-13", firstPayDate: "2026-12-18" });
    expect(nthPeriod("fortnightly", beast, 1).payDate).toBe("2026-12-31");
    expect(nthPeriod("fortnightly", beast, 2).payDate).toBe("2027-01-15");
  });

  it("skips bank holidays when counting the cut-off and approval days", () => {
    // Pay Wed 31 Mar 2027, just after Easter: the two whole working days left are Thu 25 and Tue 30 Mar
    // (Good Friday 26 and Easter Monday 29 don't count), so hours are due by the end of Wed 24 Mar.
    expect(cutoffDay("2027-03-31")).toBe("2027-03-24");
    expect(workingDaysBefore("2027-01-04", 1)).toBe("2026-12-31");
  });

  it("won't take a first pay date the banks can't pay on", () => {
    expect(calendarProblem("fortnightly", { firstPeriodStart: "2026-12-14", firstPeriodEnd: "2026-12-27", firstPayDate: "2027-01-01" })).toMatch(/bank holiday/);
    expect(calendarProblem("fortnightly", { firstPeriodStart: "2026-12-14", firstPeriodEnd: "2026-12-27", firstPayDate: "2026-12-31" })).toBeNull();
  });
});
