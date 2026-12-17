// Setting up a new client: the three ways a client can send payroll, the bureau's standard template,
// and the steps to go live. Pure TypeScript, so the same rules run on the screen and on the server.
import type { ClientConfig, ColumnMapping, InputField, Lane, OnboardingState, PaymentRefTable } from "./types";

export const LANES: { key: Lane; name: string; short: string; who: string; setup: string }[] = [
  { key: "template", name: "Our template", short: "Template", who: "Every new and small client. The default.",
    setup: "The client fills in our standard spreadsheet. Nothing to match, almost no setup." },
  { key: "mapped", name: "Their own layout", short: "Mapped", who: "Clients who won't change how they send payroll.",
    setup: "Staff match the client's columns to ours once, then check it against a past payroll." },
  { key: "custom", name: "Custom", short: "Custom", who: "Layouts the portal can't read yet. Should be rare.",
    setup: "Needs new code before the client can go live. Agree a setup fee first." },
];

/**
 * The bureau's standard payroll template: one row per person (or per person per site), these headings, nothing else.
 * Headings are fixed so the file needs no matching. To add a field, add a row here and to INPUT_FIELDS.
 */
export const TEMPLATE_COLUMNS: { field: InputField; heading: string; help: string; width: number }[] = [
  { field: "employeeRef", heading: "Employee number", help: "Their number on your payroll. Already filled in for everyone we know about.", width: 16 },
  { field: "forename", heading: "First name", help: "Already filled in.", width: 14 },
  { field: "surname", heading: "Surname", help: "Already filled in.", width: 16 },
  { field: "site", heading: "Site", help: "Only if you have more than one site. Someone who worked at two sites gets one row for each.", width: 14 },
  { field: "basicHours", heading: "Basic hours", help: "Hours worked this period at the normal rate.", width: 12 },
  { field: "basicRate", heading: "Hourly rate", help: "£ per hour, for example 12.71.", width: 12 },
  { field: "overtimeHours", heading: "Overtime hours", help: "Hours paid at the overtime rate.", width: 14 },
  { field: "overtimeRate", heading: "Overtime rate", help: "£ per hour for overtime.", width: 13 },
  { field: "holidayHours", heading: "Holiday hours", help: "Hours of paid holiday taken this period.", width: 13 },
  { field: "holidayRate", heading: "Holiday rate", help: "£ per hour of holiday, usually the hourly rate. Needed whenever there are holiday hours.", width: 12 },
  { field: "holidayPay", heading: "Holiday pay £", help: "Only if you pay holiday as an amount instead of hours.", width: 13 },
  { field: "tronc", heading: "Tronc £", help: "Service charge shared out through the tronc.", width: 10 },
  { field: "tips", heading: "Card tips £", help: "Card tips paid through payroll.", width: 11 },
  { field: "bonus", heading: "Bonus £", help: "Bonus or commission.", width: 10 },
  { field: "ssp", heading: "SSP £", help: "Statutory sick pay, if you have worked it out.", width: 9 },
  { field: "deductions", heading: "Deductions £", help: "Amounts taken from pay for uniform, accommodation and the like.", width: 13 },
  { field: "comment", heading: "Comments", help: "Anything we should know: leaver, change of hours, advance and so on.", width: 30 },
];

export const TEMPLATE_SHEET = "Payroll";

export const templateMapping = (): ColumnMapping => ({
  columns: Object.fromEntries(TEMPLATE_COLUMNS.map((c) => [c.field, c.heading])) as ColumnMapping["columns"],
  siteRules: [],
  defaultSite: "Main",
  siteFromColumn: true,
  ignoredColumns: [],
});

/**
 * Sage payment code numbers for template clients. If every template client's Sage company is set up with these same
 * numbers, a template client needs no code setup at all. 1 to 4 are the numbers already used for Basic, Holiday, Tronc
 * and Card tips; the rest are blank until the bureau decides them.
 */
export const STANDARD_SAGE_CODES: PaymentRefTable = { Main: { basicHours: 1, holidayHours: 2, tronc: 3, tips: 4 } };

export function newClientConfig(input: { name: string; payFrequency: ClientConfig["payFrequency"]; lane: Lane; by: string; contactName?: string; contactEmail?: string }): ClientConfig {
  const onboarding: OnboardingState = { lane: input.lane, startedAt: new Date().toISOString(), startedBy: input.by, ticks: {},
    contactName: input.contactName || undefined, contactEmail: input.contactEmail || undefined };
  return {
    clientName: input.name,
    payFrequency: input.payFrequency,
    mapping: input.lane === "template" ? templateMapping() : { columns: {}, siteRules: [], defaultSite: "Main" },
    paymentRefs: input.lane === "template" ? structuredClone(STANDARD_SAGE_CODES) : { Main: {} },
    holidayRule: { type: "atLeastBasicRate" },
    maxHoursPerPeriod: { weekly: 60, fortnightly: 120, "four-weekly": 240, monthly: 260 }[input.payFrequency],
    onboarding,
  };
}

/** Moving lanes keeps everything already done; moving to the template also puts the template layout in place. */
export function changeLane(config: ClientConfig, lane: Lane): ClientConfig {
  const ob = config.onboarding!;
  const next: ClientConfig = { ...config, onboarding: { ...ob, lane } };
  if (lane === "template") {
    next.mapping = templateMapping();
    if (!Object.values(config.paymentRefs).some((r) => Object.keys(r).length)) next.paymentRefs = structuredClone(STANDARD_SAGE_CODES);
  } else if (ob.lane === "template") {
    next.mapping = { columns: {}, siteRules: [], defaultSite: "Main" };
  }
  return next;
}

/** What the portal can see for itself about a client being set up. */
export interface SetupFacts {
  employees: number;
  clientLogins: number;
  /** Real (not proof) pay runs. */
  payRuns: number;
  proof: null | { uploaded: boolean; compared: boolean; differences: number; people: number; pensionRefunds?: number };
}

export type StepKey = "custom-fee" | "custom-build" | "layout" | "sage-codes" | "rules" | "employees" | "proof" | "login";

export interface SetupStep {
  key: StepKey;
  title: string;
  why: string;
  state: "done" | "skipped" | "todo" | "waiting";
  /** Short line under the title: what was done, by whom, or what is left. */
  status: string;
  /** Ticked by a person (otherwise the portal works it out). */
  manual: boolean;
  /** May be skipped with a recorded reason. */
  skippable: boolean;
}

const LANE_STEPS: Record<Lane, StepKey[]> = {
  template: ["sage-codes", "rules", "employees", "proof", "login"],
  mapped: ["layout", "sage-codes", "rules", "employees", "proof", "login"],
  custom: ["custom-fee", "custom-build", "layout", "sage-codes", "rules", "employees", "proof", "login"],
};

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const tickLine = (t: { by: string; at: string; note?: string; skipped?: boolean }) =>
  `${t.skipped ? "Skipped" : "Done"} by ${t.by.replace(/ \((staff|client)\)$/, "")} on ${day(t.at)}${t.note ? `: ${t.note}` : ""}`;

/** The steps to get this client live, in order, each with its state. */
export function setupSteps(config: ClientConfig, facts: SetupFacts): SetupStep[] {
  const ob = config.onboarding;
  if (!ob) return [];
  const ticks = ob.ticks ?? {};
  const t = (k: StepKey) => ticks[k];
  const manual = (k: StepKey, title: string, why: string, todo: string, skippable = false): SetupStep => {
    const tk = t(k);
    return { key: k, title, why, manual: true, skippable, state: tk ? (tk.skipped ? "skipped" : "done") : "todo", status: tk ? tickLine(tk) : todo };
  };
  const auto = (k: StepKey, title: string, why: string, done: boolean, status: string, skippable = false): SetupStep => {
    const tk = t(k);
    if (!done && tk?.skipped) return { key: k, title, why, manual: false, skippable, state: "skipped", status: tickLine(tk) };
    return { key: k, title, why, manual: false, skippable, state: done ? "done" : "todo", status };
  };
  const m = config.mapping;
  const codes = Object.values(config.paymentRefs).reduce((n, r) => n + Object.values(r).filter(Boolean).length, 0);
  const lane = ob.lane;
  const out: SetupStep[] = [];
  for (const k of LANE_STEPS[lane]) {
    switch (k) {
      case "custom-fee": {
        const fee = ob.custom?.fee;
        out.push(manual(k, "Agree the custom setup fee", "Custom layouts need new code. Agree the fee before anyone starts building.",
          fee ? `Fee to agree: £${fee.toLocaleString("en-GB")}` : "Write down what needs building and the fee, then tick when the client agrees"));
        break;
      }
      case "custom-build": {
        const s = manual(k, "Build the custom reader", "A developer adds code so the portal can read this client's files. Staff can't do this step themselves.",
          ob.custom?.description ? `Needs building: ${ob.custom.description}` : "Describe what the developer needs to build");
        if (s.state === "todo" && !t("custom-fee")) s.state = "waiting";
        out.push(s);
        break;
      }
      case "layout": {
        const checked = !!m.columns.employeeRef && !!m.ignoredColumns;
        out.push(auto(k, "Match the client's file to our fields", "Done once. Load one of their real payroll files and say which column is which, and which columns we don't use.",
          checked, `${ob.layoutFrom ? `Copied from ${ob.layoutFrom}. ` : ""}${checked ? `${Object.values(m.columns).filter(Boolean).length} columns matched, ${m.ignoredColumns!.length} set aside as not used` : m.columns.employeeRef ? "Matched, but not yet checked against one of their files" : "Not matched yet"}`));
        if (lane === "custom" && out[out.length - 1].state === "todo" && !t("custom-build")) out[out.length - 1].state = "waiting";
        break;
      }
      case "sage-codes": {
        const blank = adjustmentHeadingsWithoutCode(config);
        out.push(manual(k, "Check the Sage payment codes", lane === "template"
          ? "Template clients use our standard code numbers. Check this client's Sage company uses the same numbers."
          : "Each kind of pay needs the code number it has in this client's Sage company, including every heading on their adjustment sheet if they send one.",
        blank.length ? `${blank.length} adjustment sheet heading${blank.length === 1 ? " has" : "s have"} no code yet: ${blank.join(", ")}`
          : codes ? `${codes} code${codes === 1 ? "" : "s"} entered. Tick once they match the client's Sage company.` : "No codes entered yet"));
        break;
      }
      case "rules": {
        const h = config.holidayRule;
        const rule = h.type === "accrual" ? `holiday accrues at ${h.percent}%` : h.type === "notChecked" ? "holiday pay not checked" : h.type === "rolledUp" ? `rolled-up holiday at ${h.percent}%` : "holiday rate checked against basic rate";
        out.push(manual(k, "Confirm pay frequency and checks", "So the portal flags the right things: holiday rule and the most hours anyone should work in a period.",
          `${config.payFrequency[0].toUpperCase()}${config.payFrequency.slice(1)}, ${rule}, flag over ${config.maxHoursPerPeriod} hours`));
        break;
      }
      case "employees":
        out.push(auto(k, "Load the employees", "Load everyone once from a Sage export or the client's list, so each payroll only brings in genuine new starters.",
          facts.employees > 0, facts.employees > 0 ? `${facts.employees} employee${facts.employees === 1 ? "" : "s"} loaded` : "No employees yet", true));
        break;
      case "proof": {
        const p = facts.proof;
        const tk = t(k);
        const clean = !!p?.compared && p.differences === 0;
        const explained = !!p?.compared && p.differences > 0 && !!tk && !tk.skipped;
        const status = !p ? "Not started" : !p.uploaded ? "Proof run opened: add the client's file for a past payroll" : !p.compared ? "Client's file read: add Sage's Payment Summary for the same payroll"
          : clean ? `All ${p.people} people match Sage to the penny${p.pensionRefunds ? ` (${p.pensionRefunds} only by a pension opt-out refund Sage adds, which is expected)` : ""}` : explained ? `${p.differences} difference${p.differences === 1 ? "" : "s"}, explained: ${tk!.note}` : `${p.differences} difference${p.differences === 1 ? "" : "s"} from Sage to look at`;
        const skipped = !clean && !explained && !!tk?.skipped;
        out.push({ key: k, title: "Proof run against a past payroll", manual: false, skippable: lane === "template",
          why: "Put one past payroll through the portal and compare it with what Sage actually paid. This is what proves the setup before real money depends on it.",
          state: clean || explained ? "done" : skipped ? "skipped" : "todo", status: skipped ? tickLine(tk!) : status });
        break;
      }
      case "login":
        out.push(auto(k, "Give the client their login", lane === "template"
          ? "They download the template, with their people already filled in, from their payroll page."
          : "They send their file through the portal from now on.",
        facts.clientLogins > 0, facts.clientLogins > 0 ? `${facts.clientLogins} login${facts.clientLogins === 1 ? "" : "s"} set up` : ob.contactEmail ? `Not yet. Contact: ${ob.contactName ? `${ob.contactName}, ` : ""}${ob.contactEmail}` : "Not yet"));
        break;
    }
  }
  return out;
}

/** Adjustment sheet headings (salary, mileage, uniform...) listed for this client but with no Sage code yet. */
export const adjustmentHeadingsWithoutCode = (config: ClientConfig) =>
  [...Object.entries(config.adjustments?.paymentCodes ?? {}), ...Object.entries(config.adjustments?.deductionCodes ?? {})].filter(([label, code]) => label.trim() && !code).map(([label]) => label);

export const readyToGoLive = (steps: SetupStep[]) => steps.length > 0 && steps.every((s) => s.state === "done" || s.state === "skipped");
export const isLive = (config: ClientConfig) => !config.onboarding || !!config.onboarding.liveAt;

/**
 * Starts a client from another client's file layout: a copy, not a link, so changing one later never breaks the other.
 * Column matching, site rules and the "not used" list are copied. Sage code rows are copied with no numbers, because
 * code numbers belong to each client's own Sage company and must be checked there.
 */
export function copyLayout(target: ClientConfig, source: ClientConfig): ClientConfig {
  const blank = (o: Record<string, unknown>) => Object.fromEntries(Object.keys(o).map((k) => [k, {}]));
  const zero = (o: Record<string, number> = {}) => Object.fromEntries(Object.keys(o).map((k) => [k, 0]));
  return {
    ...target,
    mapping: structuredClone(source.mapping),
    paymentRefs: Object.keys(source.paymentRefs).length ? blank(source.paymentRefs) as PaymentRefTable : target.paymentRefs,
    ...(source.adjustments ? { adjustments: { paymentCodes: zero(source.adjustments.paymentCodes), deductionCodes: zero(source.adjustments.deductionCodes) } } : {}),
    ...(source.sageEmployeeRef ? { sageEmployeeRef: source.sageEmployeeRef } : {}),
    onboarding: target.onboarding ? { ...target.onboarding, layoutFrom: source.clientName } : target.onboarding,
  };
}

/** How well a file's headings fit a saved layout: the share of that layout's matched columns found in the file. */
export function layoutFit(headers: string[], mapping: ColumnMapping): { found: number; of: number; score: number } {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const have = new Set(headers.map(norm));
  const wanted = [...new Set(Object.values(mapping.columns).filter(Boolean).map((h) => norm(h!)))];
  const found = wanted.filter((h) => have.has(h)).length;
  // A layout that also expects the file's extra columns fits better than one that only shares a few common headings.
  const known = new Set([...wanted, ...(mapping.ignoredColumns ?? []).map(norm)]);
  const extra = headers.filter((h) => h.trim() && !known.has(norm(h))).length;
  const score = wanted.length ? found / wanted.length - (mapping.ignoredColumns ? extra * 0.02 : 0) : 0;
  return { found, of: wanted.length, score };
}
