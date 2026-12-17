"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { cutoffDay } from "@/lib/engine/employeeInfo";
import { calendarProblem, knownUntil, nthPeriod, upcomingPeriods, workingDaysBefore, type ClientConfig, type PayCalendar as Cal } from "@/lib/engine";

const DAYS: Record<string, number> = { weekly: 7, fortnightly: 14, "four-weekly": 28 };
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const endFor = (freq: string, start: string) => {
  if (!start) return "";
  if (freq !== "monthly") return addDays(start, DAYS[freq] - 1);
  const d = new Date(`${start}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};
const nice = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** Same rule as the server (defaultDeadlines): 48 working hours before pay day. */
const hoursDue = (payDate: string) => `${nice(cutoffDay(payDate))}, end of day`;
/** Same rule as the server (defaultDeadlines): 3pm, so many working days before pay day. */
const approveBy = (payDate: string, days: number) => `${nice(workingDaysBefore(payDate, days))}, 3pm`;

/**
 * The payroll's pay calendar: staff enter the first period and pay date once, and each payroll then opens by itself.
 * Shows the next few payrolls it will open, so a wrong date is seen before it matters.
 */
export function PayCalendar({ client, onSaved, intro }: { client: { id: string; config: ClientConfig }; onSaved: () => void; intro?: string }) {
  const cfg = client.config;
  const cal = cfg.payCalendar;
  const freq = cfg.payFrequency;
  const [edit, setEdit] = useState(!cal);
  const [f, setF] = useState({ firstPeriodStart: cal?.firstPeriodStart ?? "", firstPeriodEnd: cal?.firstPeriodEnd ?? "", firstPayDate: cal?.firstPayDate ?? "", approveWorkingDays: cal?.approveWorkingDays ?? 1 });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const draft: Cal | null = edit && !calendarProblem(freq, f) ? { ...f, setAt: today, setBy: "" } : null;
  const shown = edit ? draft : cal ?? null;
  const next = shown ? (edit ? [0, 1, 2].map((n) => nthPeriod(freq, shown, n)) : upcomingPeriods(freq, shown, today)) : [];
  const save = async () => {
    setErr(""); setBusy(true);
    try { await api(`/clients/${client.id}/pay-calendar`, { method: "PUT", json: f }); setEdit(false); onSaved(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 text-sm text-slate-600">
      {intro && <p>{intro}</p>}
      {!edit && cal && (
        <p>{freq[0].toUpperCase() + freq.slice(1)}, client approves {(cal.approveWorkingDays ?? 1) === 0 ? "by 3pm on pay day" : `by 3pm, ${cal.approveWorkingDays ?? 1} working day${(cal.approveWorkingDays ?? 1) > 1 ? "s" : ""} before pay day`}. Set by {cal.setBy} on {nice(cal.setAt.slice(0, 10))}. <button className="font-semibold text-brand-700" onClick={() => setEdit(true)}>Change</button></p>
      )}
      {edit && (
        <>
          <p>Enter the {freq} payroll that comes next: its period and the day staff are paid. Every payroll after it opens by itself.</p>
          <div className="grid max-w-2xl gap-3 sm:grid-cols-3">
            <div><label className="label">Period start</label><input type="date" className="input" value={f.firstPeriodStart} onChange={(e) => setF({ ...f, firstPeriodStart: e.target.value, firstPeriodEnd: f.firstPeriodEnd && f.firstPeriodStart ? f.firstPeriodEnd : endFor(freq, e.target.value) })} /></div>
            <div><label className="label">Period end</label><input type="date" className="input" value={f.firstPeriodEnd} onChange={(e) => setF({ ...f, firstPeriodEnd: e.target.value })} /></div>
            <div><label className="label">Pay date</label><input type="date" className="input" value={f.firstPayDate} onChange={(e) => setF({ ...f, firstPayDate: e.target.value })} /></div>
          </div>
          <div className="max-w-2xl">
            <label className="label">Client approves by</label>
            <select className="input" value={f.approveWorkingDays} onChange={(e) => setF({ ...f, approveWorkingDays: Number(e.target.value) })}>
              {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n === 0 ? "3pm on pay day" : `3pm, ${n} working day${n > 1 ? "s" : ""} before pay day`}</option>)}
            </select>
            <p className="mt-1 text-xs">Allow time for the bank payment after they approve: BACS needs the file about two working days before pay day; Faster Payments can go the day before.</p>
          </div>
          {f.firstPeriodStart && f.firstPeriodEnd && f.firstPayDate && calendarProblem(freq, f) && <p className="text-amber-700">{calendarProblem(freq, f)}</p>}
        </>
      )}
      {next.length > 0 && (
        <div className="max-w-2xl overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="bg-slate-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{edit ? "The first three payrolls it will open" : "Next payrolls"}</div>
          <table className="w-full text-sm"><tbody className="divide-y divide-slate-100">
            {next.map((p) => (
              <tr key={p.n}><td className="px-3 py-2 font-semibold text-ink">{p.label}</td><td className="px-3 py-2">{nice(p.periodStart)} to {nice(p.periodEnd)}</td><td className="px-3 py-2">hours due by {hoursDue(p.payDate)}</td><td className="px-3 py-2">approve by {approveBy(p.payDate, (edit ? f.approveWorkingDays : cal?.approveWorkingDays) ?? 1)}</td></tr>
            ))}
          </tbody></table>
        </div>
      )}
      {edit && <p className="text-xs">A pay day on a weekend or bank holiday (England and Wales) moves to the working day before, and cut-offs skip bank holidays too. Bank holidays are listed up to {nice(knownUntil)}.</p>}
      {edit && (
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary" disabled={busy || !draft} onClick={save}>{cal ? "Save the new calendar" : "Save the pay calendar"}</button>
          {cal && <button className="btn-ghost" onClick={() => setEdit(false)}>Cancel</button>}
          {err && <span className="text-rose-600">{err}</span>}
        </div>
      )}
    </div>
  );
}
