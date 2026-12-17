"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useParams } from "next/navigation";
import { api, date, gbp } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Empty, Modal, StatusPill, Tabs } from "@/components/ui";
import { Messages } from "@/components/Messages";
import { MappingEditor } from "@/components/MappingEditor";
import { PayCalendar } from "@/components/PayCalendar";
import { AddStarter } from "@/components/AddStarter";
import { EditEmployee } from "@/components/EditEmployee";
import { cutoffAt, missedRun, missingEmployeeInfo, requiredDetails, type InfoField } from "@/lib/engine/employeeInfo";
import { dayLong, dueShort } from "@/components/journey";
import { EmployeeImport } from "@/components/EmployeeImport";
import { Onboarding } from "@/components/Onboarding";
import { LANES } from "@/lib/engine/onboarding";

type T = "setup" | "runs" | "employees" | "mapping" | "messages" | "invoices";

export function ClientPage() {
  const { id, tab } = useParams<{ id: string; tab?: string }>();
  const router = useRouter();
  const { user } = useSession();
  const staff = user?.role === "staff";
  const [client, setClient] = useState<any>(null);
  const load = () => api(`/clients/${id}`).then(setClient);
  useEffect(() => { load(); }, [id]);
  if (!client) return null;
  const ob = client.config.onboarding;
  const settingUp = staff && ob && !ob.liveAt;
  // A client still being set up opens on its Setup page.
  const t = (tab as T) ?? (settingUp ? "setup" : "runs");
  const tabs: { key: T; label: string }[] = [
    ...(staff && ob ? [{ key: "setup" as T, label: settingUp ? "Setup" : "Setup (live)" }] : []),
    { key: "runs" as T, label: staff ? "Pay runs" : "Pay history" },
    { key: "employees", label: "Employees" },
    ...(staff ? [{ key: "mapping" as T, label: "Report mapping and rules" }] : []),
    { key: "messages", label: "Messages" },
    { key: "invoices", label: "Invoices" },
  ];
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div><h1 className="text-2xl font-bold">{client.name}</h1><p className="text-sm text-slate-500"><span className="capitalize">{client.config.payFrequency}</span> payroll{staff && ob ? ` · ${LANES.find((l) => l.key === ob.lane)?.name.toLowerCase()}` : ""}</p></div>
        {settingUp && <span className="pill bg-amber-100 text-amber-800">Setting up: not live yet</span>}
      </div>
      <Tabs value={t} onChange={(k) => router.push(`/clients/${id}/${k}`)} tabs={tabs} />
      {t === "setup" && staff && <Onboarding client={client} onChanged={load} />}
      {t === "runs" && <Runs client={client} staff={!!staff} onConfigChanged={load} />}
      {t === "employees" && <Employees clientId={client.id} staff={!!staff} savedMap={client.config?.starterColumns} required={requiredDetails(client.config)} onConfigChanged={load} />}
      {t === "mapping" && staff && <MappingEditor client={client} onSaved={load} />}
      {t === "messages" && <Messages clientId={client.id} />}
      {t === "invoices" && <Invoices clientId={client.id} staff={!!staff} />}
    </div>
  );
}

function Runs({ client, staff, onConfigChanged }: { client: any; staff: boolean; onConfigChanged: () => void }) {
  const clientId = client.id;
  const [runs, setRuns] = useState<any[]>([]);
  const [show, setShow] = useState(false);
  const [f, setF] = useState({ label: "", periodStart: "", periodEnd: "", payDate: "" });
  const load = () => api(`/clients/${clientId}/runs`).then(setRuns);
  useEffect(() => { load(); }, [clientId]);
  return (
    <div className="space-y-4">
      {staff && (
        <div className="card space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold">Pay calendar</h3>
              <p className="text-sm text-slate-500">{client.config.payCalendar ? "Each payroll opens by itself. The next one is always open, so the client can send hours." : "Not set: payrolls only open when someone opens them here."}</p>
            </div>
            <button className="btn-ghost" onClick={() => setShow(true)}>Open an extra pay run</button>
          </div>
          <PayCalendar client={client} onSaved={() => { onConfigChanged(); load(); }} />
        </div>
      )}
      {runs.length === 0 ? <Empty>No pay runs yet.</Empty> : (
        <div className="card overflow-hidden">
          <table className="w-full"><thead className="bg-slate-50"><tr><th className="th">Pay run</th><th className="th">Period</th><th className="th">Pay date</th><th className="th">Gross</th><th className="th">Stage</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{runs.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50"><td className="td font-semibold"><Link href={`/runs/${r.id}`} className="text-brand-700">{r.label}</Link>{r.proof && <span className="pill ml-2 bg-slate-100 text-slate-600">Setup check, client can't see it</span>}</td><td className="td">{date(r.periodStart)} – {date(r.periodEnd)}</td><td className="td">{date(r.payDate)}</td><td className="td tabular-nums">{gbp(r.totals?.gross)}</td><td className="td"><StatusPill status={r.status} /></td></tr>
            ))}</tbody></table>
        </div>
      )}
      {show && (
        <Modal title="Open a new pay run" onClose={() => setShow(false)}>
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2"><label className="label">Name</label><input className="input" placeholder="e.g. WK35 (16–29 Nov)" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></div>
            <div><label className="label">Period start</label><input type="date" className="input" value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} /></div>
            <div><label className="label">Period end</label><input type="date" className="input" value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} /></div>
            <div><label className="label">Pay date</label><input type="date" className="input" value={f.payDate} onChange={(e) => setF({ ...f, payDate: e.target.value })} /></div>
          </div>
          <div className="mt-4 flex justify-end"><button className="btn-primary" disabled={!f.label || !f.periodStart || !f.periodEnd || !f.payDate} onClick={async () => { await api(`/clients/${clientId}/runs`, { json: f }); setShow(false); load(); }}>Create</button></div>
        </Modal>
      )}
    </div>
  );
}

function Employees({ clientId, staff, savedMap, required, onConfigChanged }: { clientId: string; staff: boolean; savedMap?: Record<string, string>; required: InfoField[]; onConfigChanged: () => void }) {
  const [rows, setRows] = useState<any[]>([]);
  const [q, setQ] = useState("");
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [filling, setFilling] = useState<any>(null);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [runs, setRuns] = useState<any[]>([]);
  const load = () => api(`/clients/${clientId}/employees`).then(setRows);
  useEffect(() => { load(); api(`/clients/${clientId}/runs`).then(setRuns).catch(() => {}); }, [clientId]);
  const missed = missedRun(runs.filter((r) => !r.proof));
  const today = new Date().toISOString().slice(0, 10);
  const nextPayroll = (r: any) => r.details?.afterCutoffOf && r.details.afterCutoffOf >= today;
  const needs = (r: any) => missingEmployeeInfo(r, today, required).filter((m) => !m.optional);
  const short: Record<string, string> = { dateOfBirth: "date of birth", gender: "gender", address: "address", startDate: "start date", starterStatement: "starter statement", bank: "bank", niNumber: "NI" };
  const incomplete = rows.filter((r) => needs(r).length);
  const list = rows.filter((r) => `${r.employeeRef} ${r.forename} ${r.surname}`.toLowerCase().includes(q.toLowerCase()) && (!onlyMissing || needs(r).length));
  const bankToConfirm = (r: any) => r.sortCode && !r.bankVerifiedBy && (String(r.details?.addedBy ?? "").includes("(client)") || r.details?.bankNeedsPhoneCheck);
  return (
    <div className="space-y-4">
      {missed && (
        <div className="card border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
          <b>The cut-off for the payroll paid {dayLong(missed.payDate)} was {dueShort(cutoffAt(missed.payDate).toISOString())}.</b>{" "}
          {staff ? "Changes and new starters the client makes now are marked to go into the next payroll." : "New starters and changes you make now will go into your next payroll."}
        </div>
      )}
      {incomplete.length > 0 ? (
        <div className="card flex flex-wrap items-center justify-between gap-3 border-amber-200 bg-amber-50 p-5">
          <div><h3 className="font-semibold text-amber-900">{incomplete.length} {incomplete.length === 1 ? "person needs" : "people need"} details before we can pay them properly</h3>
            <p className="mt-0.5 text-sm text-amber-800">{staff ? "The client sees this list on their People page." : "Fill these in now and payroll day goes quicker. Click anyone to add what's missing or change their details."}</p></div>
          <button className="btn-ghost bg-white" onClick={() => setOnlyMissing(!onlyMissing)}>{onlyMissing ? "Show everyone" : "Show only these"}</button>
        </div>
      ) : rows.length > 0 && <div className="card border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800">Everyone has the details we need.</div>}
      <div className="flex items-center justify-between gap-3">
        <input className="input max-w-xs" placeholder="Search employees" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="text-sm text-slate-500">{rows.length} employees</div>
        <div className="flex gap-2"><button className={staff ? "btn-ghost" : "btn-primary"} onClick={() => setAdding(true)}>Add new starter</button>{staff && <button className="btn-primary" onClick={() => setImporting(true)}>Import employees</button>}</div>
      </div>
      {adding && <AddStarter clientId={clientId} staff={staff} lateNote={!staff && missed ? `The cut-off for the ${dayLong(missed.payDate)} payroll has passed, so new starters you add now will be paid from your next payroll.` : undefined} savedMap={savedMap} onClose={() => { setAdding(false); onConfigChanged(); }} onDone={load} />}
      {filling && <EditEmployee clientId={clientId} emp={filling} staff={staff} lateNote={!staff && missed ? `The cut-off for the ${dayLong(missed.payDate)} payroll has passed, so changes you make now go into your next payroll.` : undefined} onClose={() => setFilling(null)} onDone={load} />}
      {importing && <EmployeeImport clientId={clientId} onDone={() => { setImporting(false); load(); }} onCancel={() => setImporting(false)} />}
      <div className="card overflow-x-auto">
        <table className="w-full whitespace-nowrap">
          <thead className="bg-slate-50"><tr><th className="th">Ref</th><th className="th">Name</th><th className="th">Date of birth</th><th className="th">NI number</th><th className="th">Bank</th><th className="th">Holiday balance</th><th className="th">Status</th><th className="th" /></tr></thead>
          <tbody className="divide-y divide-slate-100">{list.map((r) => {
            const m = needs(r);
            return (
              <tr key={r.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setFilling(r)}>
                <td className="td font-medium">{r.employeeRef}</td><td className="td">{r.forename} {r.surname}</td><td className="td">{date(r.dateOfBirth)}</td><td className="td font-mono text-xs">{r.niNumber ?? "–"}</td>
                <td className="td font-mono text-xs">{r.sortCode ? `${r.sortCode} ${r.accountNumber}` : "–"}</td>
                <td className="td tabular-nums">{r.holidayBalanceHours != null ? `${r.holidayBalanceHours} h` : "–"}</td>
                <td className="td">{nextPayroll(r) ? <span className="pill bg-sky-100 text-sky-800" title={`Changed after the cut-off for the ${r.details.afterCutoffOf} payroll`}>{staff ? "Late change: apply from next payroll" : "Goes in next payroll"}</span> : r.leaveDate ? <span className="pill bg-slate-100">Left {date(r.leaveDate)}</span> : m.length ? <span className="pill bg-amber-100 text-amber-800" title={m.map((x) => `${x.label}: ${x.why}`).join("\n")}>Needs {m.map((x) => short[x.field]).join(", ")}</span> : bankToConfirm(r) ? <span className="pill bg-sky-100 text-sky-800">{staff ? "Bank to confirm by phone" : "We're confirming bank details"}</span> : <span className="pill bg-emerald-100 text-emerald-800">Complete</span>}</td>
                <td className="td text-right">{m.length > 0 && !r.leaveDate ? <span className="btn-primary !py-1 text-xs">Add missing details</span> : <span className="text-xs font-semibold text-slate-500">Edit</span>}</td>
              </tr>);
          })}</tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">Click anyone to change their details. {staff ? "Bank changes stay unconfirmed until someone phones the employee." : "If you change bank details, we phone the employee to confirm them before we pay into the new account."}</p>
    </div>
  );
}

function Invoices({ clientId, staff }: { clientId: string; staff: boolean }) {
  const [rows, setRows] = useState<any[]>([]);
  const [show, setShow] = useState(false);
  const [f, setF] = useState({ reference: "", description: "", amount: "", dueDate: "", paymentUrl: "" });
  const load = () => api(`/clients/${clientId}/invoices`).then(setRows);
  useEffect(() => { load(); }, [clientId]);
  return (
    <div className="space-y-4">
      {staff && <div className="flex items-center justify-between"><p className="text-sm text-slate-500">Raise invoices in your accounting software, then add them here with the payment link so the client can see and pay them.</p><button className="btn-primary" onClick={() => setShow(true)}>Add invoice</button></div>}
      {rows.length === 0 ? <Empty>No invoices.</Empty> : (
        <div className="card divide-y divide-slate-100">
          {rows.map((i) => (
            <div key={i.id} className="flex items-center justify-between px-5 py-3 text-sm">
              <div><div className="font-semibold">{i.reference}</div><div className="text-xs text-slate-500">{i.description} · due {date(i.dueDate)}</div></div>
              <div className="flex items-center gap-3">
                <span className="font-semibold tabular-nums">{gbp(i.amount)}</span>
                <span className={`pill ${i.status === "paid" ? "bg-emerald-100 text-emerald-800" : i.status === "void" ? "bg-slate-100" : "bg-amber-100 text-amber-800"}`}>{i.status}</span>
                {!staff && i.status === "unpaid" && i.paymentUrl && <a className="btn-primary" href={i.paymentUrl} target="_blank" rel="noreferrer">Pay now</a>}
                {staff && i.status === "unpaid" && <button className="btn-ghost" onClick={async () => { await api(`/invoices/${i.id}/status`, { json: { status: "paid" } }); load(); }}>Mark paid</button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {show && (
        <Modal title="Add invoice" onClose={() => setShow(false)}>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Reference</label><input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
            <div><label className="label">Amount (£)</label><input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
            <div className="col-span-2"><label className="label">Description</label><input className="input" placeholder="e.g. Net pay funding WK35" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
            <div><label className="label">Due date</label><input type="date" className="input" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></div>
            <div><label className="label">Payment link (optional)</label><input className="input" placeholder="https://…" value={f.paymentUrl} onChange={(e) => setF({ ...f, paymentUrl: e.target.value })} /></div>
          </div>
          <div className="mt-4 flex justify-end"><button className="btn-primary" onClick={async () => { await api(`/clients/${clientId}/invoices`, { json: { ...f, amount: Number(f.amount), paymentUrl: f.paymentUrl || null } }); setShow(false); load(); }}>Add</button></div>
        </Modal>
      )}
    </div>
  );
}
