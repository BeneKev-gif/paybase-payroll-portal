"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, date, gbp } from "@/lib/api";
import { STEPS } from "@/lib/status";
import { StatusPill } from "@/components/ui";
import { NewClient } from "@/components/NewClient";
import { LANES } from "@/lib/engine/onboarding";

interface Run { id: string; clientId: string; clientName: string; label: string; status: string; payDate: string; totals: { gross: number; employees: number } | null }
interface ClientRow { id: string; name: string; payFrequency: string; latestRun: Run | null; setup: { lane: string } | null }

export function StaffDashboard() {
  const [data, setData] = useState<{ runs: Run[]; openRequests: number } | null>(null);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [adding, setAdding] = useState(false);
  useEffect(() => { api("/dashboard").then(setData); api("/clients").then(setClients); if (new URLSearchParams(window.location.search).get("new")) setAdding(true); }, []);
  if (!data) return null;
  const active = data.runs.filter((r) => r.status !== "completed");
  const needsUs = active.filter((r) => ["bureau_review", "approved_for_processing", "processing"].includes(r.status));
  const today = new Date().toISOString().slice(0, 10);
  const dueSoon = active.filter((r) => r.payDate <= new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10));
  return (
    <div className="space-y-8">
      {adding && <NewClient onClose={() => setAdding(false)} />}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-bold">Clients and pay runs</h1>
          <p className="text-slate-500">{active.length} payrolls in progress, {needsUs.length} need the bureau, {dueSoon.length} pay within 5 days.</p>
        </div>
        <button className="btn-primary" onClick={() => setAdding(true)}>Set up a new client</button>
      </div>
      <div className="grid gap-4 md:grid-cols-4">
        <div className="card p-5"><div className="label">Needs the bureau</div><div className="text-3xl font-bold text-violet-700">{needsUs.length}</div></div>
        <div className="card p-5"><div className="label">With clients</div><div className="text-3xl font-bold text-amber-600">{active.filter((r) => ["awaiting_data", "client_fixing", "awaiting_client_approval"].includes(r.status)).length}</div></div>
        <div className="card p-5"><div className="label">Paying within 5 days</div><div className="text-3xl font-bold text-rose-600">{dueSoon.length}</div></div>
        <div className="card p-5"><div className="label">Open requests to clients</div><div className="text-3xl font-bold">{data.openRequests}</div></div>
      </div>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Pay runs by stage</h2>
        <div className="grid gap-3 overflow-x-auto md:grid-cols-3 xl:grid-cols-6">
          {STEPS.filter((s) => s.key !== "completed").map((s) => {
            const rs = active.filter((r) => r.status === s.key);
            return (
              <div key={s.key} className="rounded-2xl bg-slate-100/70 p-3">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-600"><span>{s.label}</span><span className="rounded-full bg-white px-2">{rs.length}</span></div>
                <div className="space-y-2">
                  {rs.map((r) => (
                    <Link key={r.id} href={`/runs/${r.id}`} className="card block p-3 transition hover:shadow-md">
                      <div className="text-sm font-semibold">{r.clientName}</div>
                      <div className="text-xs text-slate-500">{r.label}</div>
                      <div className={`mt-2 text-xs font-medium ${r.payDate < today ? "text-rose-600" : "text-slate-600"}`}>Pay date {date(r.payDate)}</div>
                      {r.totals && <div className="text-xs text-slate-500">{r.totals.employees} employees · {gbp(r.totals.gross)}</div>}
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Clients</h2>
        <div className="card overflow-hidden">
          <table className="w-full">
            <thead className="bg-slate-50"><tr><th className="th">Client</th><th className="th">Frequency</th><th className="th">Latest pay run</th><th className="th">Stage</th><th className="th"></th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {clients.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="td font-semibold">{c.name}{c.setup && <span className="pill ml-2 bg-amber-100 text-amber-800">Setting up · {LANES.find((l) => l.key === c.setup!.lane)?.short}</span>}</td>
                  <td className="td capitalize">{c.payFrequency}</td>
                  <td className="td">{c.latestRun ? `${c.latestRun.label} · pays ${date(c.latestRun.payDate)}` : "–"}</td>
                  <td className="td">{c.latestRun && <StatusPill status={c.latestRun.status} />}</td>
                  <td className="td text-right"><Link className="text-sm font-semibold text-brand-600" href={`/clients/${c.id}`}>{c.setup ? "Continue setup" : "Open"}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
