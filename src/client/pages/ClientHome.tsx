import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api, date, gbp } from "../api";
import { useSession } from "../session";
import { StatusPill, Stepper, Empty } from "../components/ui";

export function ClientHome() {
  const { user } = useSession();
  const [runs, setRuns] = useState<any[]>([]);
  const [msgs, setMsgs] = useState<any[]>([]);
  const [invs, setInvs] = useState<any[]>([]);
  const [client, setClient] = useState<any>(null);
  useEffect(() => {
    if (!user?.clientId) return;
    api(`/clients/${user.clientId}`).then(setClient);
    api(`/clients/${user.clientId}/runs`).then(setRuns);
    api(`/clients/${user.clientId}/messages`).then(setMsgs);
    api(`/clients/${user.clientId}/invoices`).then(setInvs);
  }, [user]);
  const current = runs.find((r) => r.status !== "completed");
  const requests = msgs.filter((m) => m.kind === "request" && !m.requestDone);
  const unpaid = invs.filter((i) => i.status === "unpaid");
  const cta: Record<string, string> = { awaiting_data: "Upload payroll data", client_fixing: "Review and fix items", awaiting_client_approval: "Review and approve reports" };
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">{client?.name}</h1>
        <p className="text-slate-500">Welcome back, {user?.name.split(" ")[0]}.</p>
      </div>
      {current ? (
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-brand-50 to-white p-6">
            <div>
              <div className="label">Current payroll</div>
              <div className="text-xl font-bold">{current.label}</div>
              <div className="text-sm text-slate-500">Pay date {date(current.payDate)} · period {date(current.periodStart)} to {date(current.periodEnd)}</div>
            </div>
            <div className="flex items-center gap-3">
              <StatusPill status={current.status} />
              <Link className="btn-primary" to={`/runs/${current.id}`}>{cta[current.status] ?? "View progress"}</Link>
            </div>
          </div>
          <div className="p-6"><Stepper status={current.status} audience="client" /></div>
        </div>
      ) : <Empty>No payroll in progress. We will open the next period for you.</Empty>}

      <div className="grid gap-6 md:grid-cols-2">
        <div className="card p-6">
          <h2 className="mb-3 font-semibold">We need from you {requests.length > 0 && <span className="pill ml-1 bg-rose-100 text-rose-700">{requests.length}</span>}</h2>
          {requests.length === 0 ? <p className="text-sm text-slate-500">Nothing outstanding.</p> : (
            <ul className="space-y-2">{requests.map((r) => <li key={r.id} className="rounded-xl bg-amber-50 p-3 text-sm">{r.body}<div className="mt-1 text-xs text-slate-500">From {r.authorName}</div></li>)}</ul>
          )}
          <Link to={`/clients/${user?.clientId}/messages`} className="mt-3 inline-block text-sm font-semibold text-brand-600">Open messages →</Link>
        </div>
        <div className="card p-6">
          <h2 className="mb-3 font-semibold">Invoices</h2>
          {unpaid.length === 0 ? <p className="text-sm text-slate-500">No unpaid invoices.</p> : (
            <ul className="space-y-2">{unpaid.map((i) => (
              <li key={i.id} className="flex items-center justify-between rounded-xl bg-slate-50 p-3 text-sm">
                <div><div className="font-semibold">{i.reference}</div><div className="text-xs text-slate-500">{i.description} · due {date(i.dueDate)}</div></div>
                <div className="flex items-center gap-3"><span className="font-semibold tabular-nums">{gbp(i.amount)}</span>{i.paymentUrl && <a className="btn-primary" href={i.paymentUrl} target="_blank" rel="noreferrer">Pay</a>}</div>
              </li>))}
            </ul>
          )}
        </div>
      </div>

      <div className="card p-6">
        <h2 className="mb-3 font-semibold">Previous payrolls</h2>
        <div className="divide-y divide-slate-100">
          {runs.filter((r) => r.status === "completed").map((r) => (
            <Link key={r.id} to={`/runs/${r.id}`} className="flex items-center justify-between py-3 text-sm hover:text-brand-700">
              <span className="font-medium">{r.label}</span><span className="text-slate-500">Paid {date(r.payDate)}</span><span className="tabular-nums">{gbp(r.totals?.gross)}</span>
            </Link>
          ))}
          {runs.filter((r) => r.status === "completed").length === 0 && <p className="py-2 text-sm text-slate-500">None yet.</p>}
        </div>
      </div>
    </div>
  );
}
