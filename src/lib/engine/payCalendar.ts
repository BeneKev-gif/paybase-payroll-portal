import type { ClientConfig } from "./types";
import { nonWorkingReason, workingDayOnOrBefore } from "./bankHolidays";

/**
 * A client's pay calendar: staff enter the first period and pay date once, and every later payroll
 * opens by itself from the pay frequency. Dates are ISO yyyy-mm-dd.
 */
export interface PayCalendar {
  firstPeriodStart: string;
  firstPeriodEnd: string;
  firstPayDate: string;
  /** When it was set: periods paid before this day are never opened by the calendar. */
  setAt: string;
  setBy: string;
  /** The client approves by 3pm this many working days before pay day (default 1), so the bank payment lands in time. */
  approveWorkingDays?: number;
}

export interface CalendarPeriod {
  /** 0 for the first period, 1 for the next, and so on. */
  n: number;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  label: string;
}

type Freq = ClientConfig["payFrequency"];

const DAYS: Record<Exclude<Freq, "monthly">, number> = { weekly: 7, fortnightly: 14, "four-weekly": 28 };

const parse = (iso: string) => new Date(`${iso}T00:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (iso: string, n: number) => { const d = parse(iso); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const isMonthEnd = (iso: string) => { const d = parse(iso); return d.getUTCDate() === lastDay(d.getUTCFullYear(), d.getUTCMonth()); };

/** Same day n months on, kept to the month end when the first date was a month end (31 Jan -> 28 Feb -> 31 Mar). */
function addMonths(iso: string, n: number, monthEnd: boolean) {
  const d = parse(iso);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + n;
  const last = lastDay(y, m);
  return fmt(new Date(Date.UTC(y, m, monthEnd ? last : Math.min(d.getUTCDate(), last))));
}


/** HMRC tax week (1-53) and tax month (1-12) of a pay date: the tax year starts on 6 April. */
export function taxWeek(payDate: string) {
  const d = parse(payDate);
  let start = Date.UTC(d.getUTCFullYear(), 3, 6);
  if (d.getTime() < start) start = Date.UTC(d.getUTCFullYear() - 1, 3, 6);
  return Math.floor((d.getTime() - start) / (7 * 86400000)) + 1;
}
export function taxMonth(payDate: string) {
  const d = parse(payDate);
  const m = d.getUTCMonth() + 1, day = d.getUTCDate();
  const n = day >= 6 ? m - 3 : m - 4;
  return ((n - 1 + 12) % 12) + 1;
}

const short = (iso: string) => parse(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function periodLabel(freq: Freq, payDate: string) {
  return freq === "monthly"
    ? `Month ${taxMonth(payDate)} (paid ${short(payDate)})`
    : `Wk ${taxWeek(payDate)} (paid ${short(payDate)})`;
}

/** The nth period of the calendar (0 = the first one staff entered). */
export function nthPeriod(freq: Freq, cal: PayCalendar, n: number): CalendarPeriod {
  let periodStart: string, periodEnd: string, payDate: string;
  if (freq === "monthly") {
    periodStart = addMonths(cal.firstPeriodStart, n, false);
    periodEnd = addMonths(cal.firstPeriodEnd, n, isMonthEnd(cal.firstPeriodEnd));
    payDate = addMonths(cal.firstPayDate, n, isMonthEnd(cal.firstPayDate));
  } else {
    const step = DAYS[freq] * n;
    periodStart = addDays(cal.firstPeriodStart, step);
    periodEnd = addDays(cal.firstPeriodEnd, step);
    payDate = addDays(cal.firstPayDate, step);
  }
  // A pay day on a weekend or bank holiday moves to the working day before, when the banks can still pay.
  payDate = workingDayOnOrBefore(payDate);
  return { n, periodStart, periodEnd, payDate, label: periodLabel(freq, payDate) };
}

/** The next few payrolls from a date, for showing staff what the calendar will do. */
export function upcomingPeriods(freq: Freq, cal: PayCalendar, from: string, count = 3): CalendarPeriod[] {
  const out: CalendarPeriod[] = [];
  for (let n = 0; n < 2000 && out.length < count; n++) {
    const p = nthPeriod(freq, cal, n);
    if (p.payDate >= from) out.push(p);
  }
  return out;
}

/**
 * Which payrolls should be open today and aren't yet. The next payroll (the first pay date from today on)
 * is always open, so the client always has somewhere to send hours; any period missed in between is opened too.
 * Once that next payroll has been approved by the client (or closed), the one after it opens too, so a client who
 * wants to send early can. Nothing paid before the calendar was set is opened, and at most `max` at a time.
 */
export function periodsToOpen(freq: Freq, cal: PayCalendar, existing: { periodStart: string; periodEnd: string; payDate: string; done?: boolean }[], today: string, max = 6): CalendarPeriod[] {
  // A payroll already open for any of the same days (staff opened it by hand, say) is left alone: never two for one period.
  const clashing = (p: CalendarPeriod) => existing.filter((r) => r.payDate === p.payDate || (r.periodStart <= p.periodEnd && r.periodEnd >= p.periodStart));
  const floor = cal.setAt.slice(0, 10);
  const out: CalendarPeriod[] = [];
  for (let n = 0; n < 2000; n++) {
    const p = nthPeriod(freq, cal, n);
    const c = clashing(p);
    if (p.payDate >= floor && !c.length) out.push(p);
    // Stop at the next payroll, unless it already exists and is finished with: then the one after it is next.
    if (p.payDate >= today && p.payDate >= floor && !(c.length && c.every((r) => r.done))) break;
  }
  return out.slice(-max);
}

/** Plain-words check of what staff typed. Returns a problem, or null. */
export function calendarProblem(freq: Freq, c: { firstPeriodStart: string; firstPeriodEnd: string; firstPayDate: string }) {
  const ok = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(parse(s).getTime());
  if (!ok(c.firstPeriodStart) || !ok(c.firstPeriodEnd) || !ok(c.firstPayDate)) return "Enter the period start, period end and pay date.";
  if (c.firstPeriodEnd < c.firstPeriodStart) return "The period ends before it starts.";
  const days = (parse(c.firstPeriodEnd).getTime() - parse(c.firstPeriodStart).getTime()) / 86400000 + 1;
  if (freq === "monthly" ? days < 28 || days > 31 : days !== DAYS[freq]) {
    return `A ${freq} period is ${freq === "monthly" ? "28 to 31" : DAYS[freq]} days; this one is ${days}.`;
  }
  const why = nonWorkingReason(c.firstPayDate);
  if (why) return `${short(c.firstPayDate)} is ${why}, when the banks can't pay. Enter the pay date staff are actually paid (usually the working day before).`;
  return null;
}
