"use client";

import { useState, type ReactNode } from "react";
import { STEPS, stepIndex, statusLabel, statusTone } from "@/lib/status";

export function StatusPill({ status }: { status: string }) {
  return <span className={`pill ${statusTone[status] ?? "bg-slate-100"}`}>{statusLabel(status)}</span>;
}

export function Severity({ s }: { s: string }) {
  const map: Record<string, string> = { blocker: "bg-rose-100 text-rose-700", warning: "bg-amber-100 text-amber-800", info: "bg-slate-100 text-slate-600" };
  const label: Record<string, string> = { blocker: "Must fix", warning: "Check", info: "For info" };
  return <span className={`pill ${map[s]}`}>{label[s] ?? s}</span>;
}

export function Stepper({ status, audience }: { status: string; audience: "client" | "staff" }) {
  const current = stepIndex(status);
  return (
    <ol className="grid grid-cols-7 gap-2">
      {STEPS.map((s, i) => {
        const done = i < current || status === "completed";
        const active = i === current && status !== "completed";
        return (
          <li key={s.key} className="flex flex-col gap-2">
            <div className={`h-1.5 rounded-full ${done ? "bg-emerald-500" : active ? "bg-brand-500" : "bg-slate-200"}`} />
            <div className="flex items-start gap-2">
              <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${done ? "bg-emerald-500 text-white" : active ? "bg-brand-600 text-white" : "bg-slate-200 text-slate-500"}`}>{done ? "✓" : i + 1}</span>
              <div>
                <div className={`text-xs font-semibold ${active ? "text-ink" : "text-slate-500"}`}>{s.label}</div>
                {active && <div className="text-[11px] text-slate-500">{audience === "client" ? s.client : s.staff}</div>}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="card p-4">
      <div className="label">{label}</div>
      <div className="text-xl font-semibold tabular-nums text-ink">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className={`card w-full p-6 ${wide ? "max-h-[92vh] max-w-6xl overflow-y-auto" : "max-w-lg"}`} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold">{title}</h3>
          <button className="text-slate-400 hover:text-slate-600" onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ReasonModal({ title, help, cta, onSubmit, onClose }: { title: string; help: string; cta: string; onSubmit: (reason: string) => Promise<void>; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onClose}>
      <p className="mb-3 text-sm text-slate-600">{help}</p>
      <textarea className="input h-28" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (kept in the audit trail)" autoFocus />
      {err && <p className="mt-2 text-sm text-rose-600">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={busy || reason.trim().length < 5} onClick={async () => { setBusy(true); try { await onSubmit(reason); onClose(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } }}>{cta}</button>
      </div>
    </Modal>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">{children}</div>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string; badge?: number }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
      {tabs.map((t) => (
        <button key={t.key} onClick={() => onChange(t.key)} className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${value === t.key ? "bg-white text-ink shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>
          {t.label}{t.badge ? <span className="ml-1.5 rounded-full bg-rose-500 px-1.5 text-[10px] text-white">{t.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}
