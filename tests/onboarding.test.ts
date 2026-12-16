import { describe, expect, it } from "vitest";
import { TEMPLATE_COLUMNS, TEMPLATE_SHEET, applyMapping, buildSageLines, changeLane, newClientConfig, readyToGoLive, setupSteps, type SetupFacts } from "@/lib/engine";

const facts = (f: Partial<SetupFacts> = {}): SetupFacts => ({ employees: 0, clientLogins: 0, payRuns: 0, proof: null, ...f });
const header = TEMPLATE_COLUMNS.map((c) => c.heading);
const row = (vals: Record<string, string | number>) => header.map((h) => vals[h] ?? null);

describe("standard template", () => {
  const cfg = newClientConfig({ name: "New Cafe", payFrequency: "weekly", lane: "template", by: "Jordan" });

  it("reads a filled-in template with no setup and builds the Sage import from the standard codes", () => {
    const sheet = [header, row({ "Employee number": 1, "First name": "Ann", Surname: "Lee", "Basic hours": 20, "Hourly rate": 12.71, "Tronc £": 30 }), row({ "Employee number": 2, "First name": "Bo", Surname: "Ng" })];
    const r = applyMapping(sheet, cfg.mapping);
    expect(r.issues).toEqual([]);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0]).toMatchObject({ employeeRef: "1", forename: "Ann", site: "Main", basicHours: 20, tronc: 30 });
    expect(buildSageLines(r.lines, cfg).map((l) => [l.employeeRef, l.paymentRef, l.hours, l.rate])).toEqual([["1", 1, 20, 12.71], ["1", 3, 1, 30]]);
  });

  it("uses the site column's own text as the site", () => {
    const sheet = [header, row({ "Employee number": 1, Site: "Leeds", "Basic hours": 5, "Hourly rate": 13 })];
    expect(applyMapping(sheet, cfg.mapping).lines[0].site).toBe("Leeds");
  });

  it("stops when the client adds a column with figures in it, rather than leaving that pay out", () => {
    const sheet = [[...header, "Mileage £", "Notes 2"], [...row({ "Employee number": 1, "Basic hours": 5, "Hourly rate": 13 }), 45.5, "fine"]];
    const r = applyMapping(sheet, cfg.mapping);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ code: "NEW_COLUMN", severity: "blocker", clearableBy: "bureau" });
    expect(r.issues[0].title).toContain("Mileage £");
  });

  it("does not flag columns staff set aside, or columns on layouts never checked (existing clients)", () => {
    const sheet = [["Emp", "Hours", "Rate", "Phone"], [1, 5, 13, 7700900123]];
    const base = { columns: { employeeRef: "Emp", basicHours: "Hours", basicRate: "Rate" }, siteRules: [], defaultSite: "Main" };
    expect(applyMapping(sheet, base).issues).toEqual([]);
    expect(applyMapping(sheet, { ...base, ignoredColumns: ["Phone"] }).issues).toEqual([]);
    expect(applyMapping(sheet, { ...base, ignoredColumns: [] }).issues[0].code).toBe("NEW_COLUMN");
  });

  it("names its sheet", () => expect(TEMPLATE_SHEET).toBe("Payroll"));
});

describe("setup steps", () => {
  it("template clients have six steps and can go live once they are done", () => {
    const cfg = newClientConfig({ name: "New Cafe", payFrequency: "weekly", lane: "template", by: "Jordan" });
    expect(setupSteps(cfg, facts()).map((s) => s.key)).toEqual(["sage-codes", "rules", "employees", "proof", "login", "first-run"]);
    const at = new Date().toISOString();
    cfg.onboarding!.ticks = { "sage-codes": { by: "Jordan", at }, rules: { by: "Jordan", at }, proof: { by: "Jordan", at, skipped: true, note: "Brand new business, no past payroll" } };
    const steps = setupSteps(cfg, facts({ employees: 4, clientLogins: 1, payRuns: 1 }));
    expect(steps.find((s) => s.key === "proof")!.state).toBe("skipped");
    expect(readyToGoLive(steps)).toBe(true);
  });

  it("a proof run with differences needs them explained; mapped clients can't skip it", () => {
    const cfg = newClientConfig({ name: "Big Co", payFrequency: "monthly", lane: "mapped", by: "Jordan" });
    const proof = (f: SetupFacts["proof"]) => setupSteps(cfg, facts({ proof: f })).find((s) => s.key === "proof")!;
    expect(proof(null).skippable).toBe(false);
    expect(proof({ uploaded: true, compared: true, differences: 0, people: 30 }).state).toBe("done");
    expect(proof({ uploaded: true, compared: true, differences: 2, people: 30 }).state).toBe("todo");
    cfg.onboarding!.ticks.proof = { by: "Jordan", at: new Date().toISOString(), note: "Two opt-out refunds Sage adds" };
    expect(proof({ uploaded: true, compared: true, differences: 2, people: 30 }).state).toBe("done");
  });

  it("custom clients wait on the fee, then the build, before the layout", () => {
    const cfg = newClientConfig({ name: "Guards Ltd", payFrequency: "monthly", lane: "custom", by: "Jordan" });
    const s = setupSteps(cfg, facts());
    expect(s.slice(0, 3).map((x) => [x.key, x.state])).toEqual([["custom-fee", "todo"], ["custom-build", "waiting"], ["layout", "waiting"]]);
    expect(readyToGoLive(s)).toBe(false);
  });

  it("the layout step counts only once it has been checked against a real file", () => {
    let cfg = newClientConfig({ name: "Big Co", payFrequency: "monthly", lane: "mapped", by: "Jordan" });
    cfg.mapping.columns = { employeeRef: "Emp" };
    expect(setupSteps(cfg, facts())[0].state).toBe("todo");
    cfg.mapping.ignoredColumns = ["Phone"];
    expect(setupSteps(cfg, facts())[0].state).toBe("done");
    cfg = changeLane(cfg, "template");
    expect(cfg.mapping.columns.employeeRef).toBe("Employee number");
  });
});

describe("matching another client's layout", () => {
  it("copies the layout and the code rows, but not the Sage code numbers", async () => {
    const { BEAST_PRESET, copyLayout, layoutFit } = await import("@/lib/engine");
    const target = newClientConfig({ name: "Beast Two", payFrequency: "weekly", lane: "mapped", by: "Jordan" });
    const c = copyLayout(target, { ...BEAST_PRESET, mapping: { ...BEAST_PRESET.mapping, ignoredColumns: ["Notes"] } });
    expect(c.mapping.columns.basicHours).toBe("Basic Hours");
    expect(c.mapping).not.toBe(BEAST_PRESET.mapping);
    expect(c.paymentRefs).toEqual({ Main: {}, Maddox: {}, City: {}, "Second role": {} });
    expect(c.payFrequency).toBe("weekly");
    expect(c.onboarding!.layoutFrom).toBe("Beast");
    expect(setupSteps(c, facts())[0]).toMatchObject({ state: "done" });
    const beastHeaders = Object.values(BEAST_PRESET.mapping.columns) as string[];
    expect(layoutFit(beastHeaders, BEAST_PRESET.mapping).score).toBe(1);
    expect(layoutFit(["Emp", "Hours"], BEAST_PRESET.mapping).found).toBe(0);
  });
});
