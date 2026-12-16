"use client";

import type { ReactNode } from "react";

/** Dates in the words people use: "Friday 18 December", "Mon 15 Dec, 12:00". */
export const dayLong = (s?: string | null) => (s ? new Date(s).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }) : "–");
export const dayShort = (s?: string | null) => (s ? new Date(s).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "–");
export const dueShort = (s?: string | null) => {
  if (!s) return "–";
  const d = new Date(s);
  // A midnight deadline reads as the end of the day before ("Mon 21 Dec, end of day"), not "Tue 22 Dec, 00:00".
  if (d.getHours() === 0 && d.getMinutes() === 0) return `${dayShort(new Date(d.getTime() - 60e3).toISOString())}, end of day`;
  return `${dayShort(s)}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};
export const dm = (s?: string | null) => (s ? new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "–");

export function periodWord(freq?: string) {
  return ({ weekly: "Week", fortnightly: "Fortnight", fourweekly: "Four weeks", "four-weekly": "Four weeks", monthly: "Month" } as Record<string, string>)[freq ?? ""] ?? "Pay period";
}
export function periodName(freq?: string) {
  return ({ weekly: "week", fortnightly: "fortnight", monthly: "month" } as Record<string, string>)[freq ?? ""] ?? "period";
}

/** Hours or days until a deadline, in words. Negative means overdue. */
export function timeLeft(s?: string | null) {
  if (!s) return "";
  const ms = new Date(s).getTime() - Date.now();
  const h = Math.round(Math.abs(ms) / 3600000);
  const words = h < 1 ? "under an hour" : h < 48 ? `${h}h` : `${Math.round(h / 24)} days`;
  return ms < 0 ? `${words} overdue` : `in ${words}`;
}

/** "Pay tomorrow", "Pay Fri 18 Dec". */
export function payWhen(payDate?: string, done = false) {
  if (!payDate) return "";
  const days = Math.round((new Date(`${payDate}T00:00:00`).getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
  if (days === 0) return "Pay today";
  if (days === 1) return "Pay tomorrow";
  if (days < 0) return done ? `Paid ${dayShort(payDate)}` : `Pay date ${dayShort(payDate)} passed`;
  return `Pay ${dayShort(payDate)}`;
}

/** The client's four steps. Bureau work in between is shown as "we're running it". */
export function clientStep(run: { status: string; clientApprovedAt?: string | null }) {
  switch (run.status) {
    case "awaiting_data": return 0;
    case "client_fixing": return 1;
    case "bureau_review": case "approved_for_processing": case "processing": return 2;
    case "awaiting_client_approval": return run.clientApprovedAt ? 3 : 2;
    default: return 4;
  }
}

export interface TrackStep { title: string; sub: ReactNode }

export function Tracker({ steps, current }: { steps: TrackStep[]; current: number }) {
  return (
    <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {steps.map((s, i) => {
        const done = i < current, active = i === current;
        return (
          <li key={i} className={`rounded-xl border p-3.5 ${active ? "border-brand-200 bg-brand-50" : "border-slate-200 bg-white"}`}>
            <div className="flex items-center gap-2.5">
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${done ? "bg-emerald-600 text-white" : active ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-500"}`}>
                {done ? <Tick /> : i + 1}
              </span>
              <span className={`text-sm font-semibold ${active ? "text-brand-700" : done ? "text-ink" : "text-slate-600"}`}>{s.title}</span>
            </div>
            <div className="mt-1 pl-[34px] text-xs text-slate-500">{s.sub}</div>
          </li>
        );
      })}
    </ol>
  );
}

export function Tick({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return <svg viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>;
}

export function FileIcon({ className = "h-8 w-8" }: { className?: string }) {
  return <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>;
}

export function Deadline({ children, tone = "amber" }: { children: ReactNode; tone?: "amber" | "slate" | "emerald" | "rose" }) {
  const c = { amber: "bg-amber-50 text-amber-800 ring-amber-200", slate: "bg-slate-100 text-slate-700 ring-slate-200", emerald: "bg-emerald-50 text-emerald-800 ring-emerald-200", rose: "bg-rose-50 text-rose-800 ring-rose-200" }[tone];
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 ${c}`}>{children}</span>;
}

/** HMRC electronic payments are due on the 22nd after the tax month (6th to 5th) the pay date falls in. */
export function hmrcDue(payDate: string) {
  const d = new Date(`${payDate}T00:00:00`);
  const m = d.getDate() <= 5 ? d.getMonth() : d.getMonth() + 1;
  return new Date(d.getFullYear(), m, 22).toISOString();
}

export function Dropzone({ onFiles, multiple, title, hint, accept, button }: { onFiles: (f: File[]) => void; multiple?: boolean; title: string; hint: string; accept: string; button?: string }) {
  return (
    <label
      onDragOver={(e) => { e.preventDefault(); e.currentTarget.dataset.drag = "1"; }}
      onDragLeave={(e) => { delete e.currentTarget.dataset.drag; }}
      onDrop={(e) => { e.preventDefault(); delete e.currentTarget.dataset.drag; const fs = [...e.dataTransfer.files]; if (fs.length) onFiles(fs); }}
      className="flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed border-slate-300 bg-white px-6 py-10 text-center transition hover:border-brand-400 hover:bg-brand-50/40 data-[drag]:border-brand-500 data-[drag]:bg-brand-50">
      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><FileIcon className="h-6 w-6" /></span>
      <span className="mt-3 text-[15px] font-semibold text-ink">{title}</span>
      <span className="mt-1 text-sm text-slate-500">{hint}</span>
      {button && <span className="btn-primary mt-4">{button}</span>}
      <input type="file" className="hidden" accept={accept} multiple={multiple} onChange={(e) => { const fs = [...(e.target.files ?? [])]; if (fs.length) onFiles(fs); e.target.value = ""; }} />
    </label>
  );
}
