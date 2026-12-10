import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, date, gbp } from "../api";
import { useSession } from "../session";
import { Empty, Modal, StatusPill, Tabs } from "../components/ui";
import { Messages } from "../components/Messages";
import { MappingEditor } from "../components/MappingEditor";
import { AddStarter } from "../components/AddStarter";
import { EmployeeImport } from "../components/EmployeeImport";

type T = "runs" | "employees" | "mapping" | "messages" | "invoices";

export function ClientPage() {
  const { id, tab } = useParams();
  const nav = useNavigate();
  const { user } = useSession();
  const staff = user?.role === "staff";
  const [client, setClient] = useState<any>(null);
  const t = (tab as T) ?? "runs";
  const load = () => api(`/clients/${id}`).then(setClient);
  useEffect(() => { load(); }, [id]);
  if (!client) return null;
  const tabs: { key: T; label: string }[] = [
    { key: "runs" as T, label: staff ? "Pay runs" : "Pay history" },
    { key: "employees", label: "Employees" },
    ...(staff ? [{ key: "mapping" as T, label: "Report mapping and rules" }] : []),
    { key: "messages", label: "Messages" },
    { key: "invoices", label: "Invoices" },
  ];
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div><h1 className="text-2xl font-bold">{client.name}</h1><p className="text-sm capitalize text-slate-500">{client.config.payFrequency} payroll</p></div>
      </div>
      <Tabs value={t} onChange={(k) => nav(`/clients/${id}/${k}`)} tabs={tabs} />
      {t === "runs" && <Runs clientId={client.id} staff={!!staff} />}
      {t === "employees" && <Employees clientId={client.id} staff={!!staff} />}
      {t === "mapping" && staff && <MappingEditor client={client} onSaved={load} />}
      {t === "messages" && <Messages clientId={client.id} />}
      {t === "invoices" && <Invoices clientId={client.id} staff={!!staff} />}
    </div>
  );
}

function Runs({ clientId, staff }: { clientId: string; staff: boolean }) {
  const [runs, setRuns] = useState<any[]>([]);
  const [show, setShow] = useState(false);
  const [f, setF] = useState({ label: "", periodStart: "", periodEnd: "", payDate: "" });
  const load = () => api(`/clients/${clientId}/runs`).then(setRuns);
  useEffect(() => { load(); }, [clientId]);
  return (
    <div className="space-y-4">
      {staff && <div className="flex justify-end"><button className="btn-primary" onClick={() => setShow(true)}>Open new pay run</button></div>}
      {runs.length === 0 ? <Empty>No pay runs yet.</Empty> : (
        <div className="card overflow-hidden">
          <table className="w-full"><thead className="bg-slate-50"><tr><th className="th">Pay run</th><th className="th">Period</th><th className="th">Pay date</th><th className="th">Gross</th><th className="th">Stage</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{runs.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50"><td className="td font-semibold"><Link to={`/runs/${r.id}`} className="text-brand-700">{r.label}</Link></td><td className="td">{date(r.periodStart)} – {date(r.periodEnd)}</td><td className="td">{date(r.payDate)}</td><td className="td tabular-nums">{gbp(r.totals?.gross)}</td><td className="td"><StatusPill status={r.status} /></td></tr>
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

function Employees({ clientId, staff }: { clientId: string; staff: boolean }) {
  const [rows, setRows] = useState<any[]>([]);
  const [q, setQ] = useState("");
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const load = () => api(`/clients/${clientId}/employees`).then(setRows);
  useEffect(() => { load(); }, [clientId]);
  const list = rows.filter((r) => `${r.employeeRef} ${r.forename} ${r.surname}`.toLowerCase().includes(q.toLowerCase()));
  const missing = (r: any) => [!r.dateOfBirth && "DOB", !r.niNumber && "NI", (!r.sortCode || !r.accountNumber) && "Bank"].filter(Boolean) as string[];
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <input className="input max-w-xs" placeholder="Search employees" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="text-sm text-slate-500">{rows.length} employees · {rows.filter((r) => missing(r).length).length} with missing details</div>
        <div className="flex gap-2"><button className={staff ? "btn-ghost" : "btn-primary"} onClick={() => setAdding(true)}>Add new starter</button>{staff && <button className="btn-primary" onClick={() => setImporting(true)}>Import employees</button>}</div>
      </div>
      {adding && <AddStarter clientId={clientId} staff={staff} onClose={() => setAdding(false)} onDone={load} />}
      {importing && <EmployeeImport clientId={clientId} onDone={() => { setImporting(false); load(); }} onCancel={() => setImporting(false)} />}
      <div className="card overflow-x-auto">
        <table className="w-full whitespace-nowrap">
          <thead className="bg-slate-50"><tr><th className="th">Ref</th><th className="th">Name</th><th className="th">Date of birth</th><th className="th">NI number</th><th className="th">Bank</th><th className="th">Holiday balance</th><th className="th">Status</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{list.map((r) => (
            <tr key={r.id}>
              <td className="td font-medium">{r.employeeRef}</td><td className="td">{r.forename} {r.surname}</td><td className="td">{date(r.dateOfBirth)}</td><td className="td font-mono text-xs">{r.niNumber ?? "–"}</td>
              <td className="td font-mono text-xs">{r.sortCode ? `${r.sortCode} ${r.accountNumber}` : "–"}</td>
              <td className="td tabular-nums">{r.holidayBalanceHours != null ? `${r.holidayBalanceHours} h` : "–"}</td>
              <td className="td">{missing(r).length ? <span className="pill bg-amber-100 text-amber-800">Missing {missing(r).join(", ")}</span> : r.leaveDate ? <span className="pill bg-slate-100">Left {date(r.leaveDate)}</span> : <span className="pill bg-emerald-100 text-emerald-800">Complete</span>}</td>
            </tr>))}</tbody>
        </table>
      </div>
      {!staff && <p className="text-xs text-slate-500">To change an existing employee's details or bank account, send us a message. Bank detail changes are always verified by the bureau before they are used.</p>}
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
