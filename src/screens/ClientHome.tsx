"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, date, gbp } from "@/lib/api";
import { useSession } from "@/lib/session";
import { waitingOnClient } from "@/lib/engine/answers";
import { cutoffAt, missingEmployeeInfo, requiredDetails } from "@/lib/engine/employeeInfo";
import { bureau } from "@/lib/brand";
import { Deadline, Tracker, clientStep, dayLong, dayShort, dm, dueShort, periodName, periodWord, timeLeft } from "@/components/journey";

/** Client home: one next step, said plainly, with the deadline. Everything else is secondary. */
export function ClientHome() {
  const { user } = useSession();
  const [runs, setRuns] = useState<any[] | null>(null);
  const [msgs, setMsgs] = useState<any[]>([]);
  const [invs, setInvs] = useState<any[]>([]);
  const [client, setClient] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [people, setPeople] = useState<any[]>([]);
  useEffect(() => {
    if (!user?.clientId) return;
    api(`/clients/${user.clientId}/employees`).then(setPeople);
    api(`/clients/${user.clientId}`).then(setClient);
    api(`/clients/${user.clientId}/runs`).then(setRuns);
    api(`/clients/${user.clientId}/messages`).then(setMsgs);
    api(`/clients/${user.clientId}/invoices`).then(setInvs);
  }, [user]);
  // The run the client should look at: the earliest one not finished, else nothing.
  // Once the client has approved a payroll, the next one (opened by the pay calendar) is what they work on.
  const unfinished = runs ? [...runs].reverse().filter((r) => r.status !== "completed") : [];
  const current = unfinished.find((r) => !r.clientApprovedAt) ?? unfinished[0];
  useEffect(() => { if (current?.id && current.status === "client_fixing") api(`/runs/${current.id}`).then(setDetail); }, [current?.id, current?.status]);
  if (!runs || !client) return null;

  const freq = client.config?.payFrequency;
  const requests = msgs.filter((m) => m.kind === "request" && !m.requestDone);
  const unpaid = invs.filter((i) => i.status === "unpaid");
  const latest = [...msgs].reverse().find((m) => m.authorRole === "staff");
  const last = runs.find((r) => r.status === "completed");
  const hour = new Date().getHours();
  const step = current ? clientStep(current) : 4;
  const needDetails = people.filter((p) => missingEmployeeInfo(p, undefined, requiredDetails(client?.config)).some((m) => !m.optional));
  const toSort = detail ? detail.issues.filter(waitingOnClient).length : null;

  const hero = (() => {
    if (!current) return { title: "Nothing to do right now", body: "We'll open your next payroll and let you know when we need your hours.", cta: null as null | string };
    switch (current.status) {
      case "awaiting_data": return { title: "Your next payroll needs one thing from you", body: `Send this ${periodName(freq)}'s hours. Upload the spreadsheet you always use: we read it as it is.`, cta: `Send this ${periodName(freq)}'s hours` };
      case "client_fixing": return { title: toSort ? `${toSort} thing${toSort > 1 ? "s" : ""} to sort before we run your payroll` : "Everything's sorted: complete your payroll", body: "Usually takes about five minutes. Everything else has already been checked.", cta: toSort ? "Sort them now" : "Complete payroll" };
      case "awaiting_client_approval":
        return current.clientApprovedAt
          ? { title: `All done. Staff are paid ${dayLong(current.payDate)}`, body: "Thank you for approving. Payslips and reports are in Documents.", cta: "See payslips and reports" }
          : { title: "Your payroll is ready to approve", body: "Check the totals and what changed, then approve. It takes a minute.", cta: "Check and approve" };
      default: return { title: "We're running your payroll", body: `Nothing for you to do. We'll ask you to approve it by ${dueShort(current.approveBy)}.`, cta: null };
    }
  })();
  const due = current?.status === "awaiting_data" || current?.status === "client_fixing" ? current.dataDueAt : current?.status === "awaiting_client_approval" && !current.clientApprovedAt ? current.approveBy : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[28px] font-bold tracking-tight">Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}, {user?.name.split(" ")[0]}</h1>
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <section className="card p-7">
            {current && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="eyebrow">{periodWord(freq)} {dm(current.periodStart)} to {dm(current.periodEnd)}</div>
                <div className="flex flex-wrap gap-2">
                  <Deadline tone="slate">Staff paid {dayLong(current.payDate)}</Deadline>
                  <Deadline tone={cutoffAt(current.payDate) < new Date() ? "rose" : "slate"}>Changes cut-off {dueShort(cutoffAt(current.payDate).toISOString())}</Deadline>
                  {due && <Deadline tone={new Date(due) < new Date() ? "rose" : "amber"}>{current.status === "awaiting_client_approval" ? "Approve by" : "Hours due"} {dueShort(due)}</Deadline>}
                </div>
              </div>
            )}
            <h2 className="mt-3 text-2xl font-bold tracking-tight">{hero.title}</h2>
            <p className="mt-1.5 max-w-xl text-slate-600">{hero.body}</p>
            {hero.cta && current && <Link href={`/runs/${current.id}`} className="btn-primary btn-lg mt-5 inline-flex">{hero.cta}</Link>}
            {current && (
              <div className="mt-7">
                <Tracker current={step} steps={[
                  { title: "Send hours", sub: step === 0 ? `You, ${due ? timeLeft(current.dataDueAt) : "now"}` : "Done" },
                  { title: "Sort anything we flag", sub: step < 1 ? "Usually 5 minutes" : step === 1 ? "You, now" : "Done" },
                  { title: "Approve the payroll", sub: step < 2 ? `By ${dueShort(current.approveBy)}` : step === 2 ? (current.status === "awaiting_client_approval" ? "You, now" : "We're running it") : "Done" },
                  { title: "Staff paid", sub: dayShort(current.payDate) },
                ]} />
              </div>
            )}
          </section>

          <section className="card flex flex-wrap items-center justify-between gap-4 p-5">
            {last ? (
              <div>
                <div className="font-semibold">Last payroll: paid {date(last.payDate)}</div>
                <div className="text-sm text-slate-500 tabular-nums">{last.totals?.employees} people · {gbp(last.totals?.gross)} gross{last.netPay ? <> · {gbp(last.netPay)} take-home</> : null}</div>
              </div>
            ) : <div className="text-sm text-slate-500">Your paid payrolls will show here.</div>}
            <div className="flex gap-2">
              {last && <Link href={`/runs/${last.id}`} className="btn-ghost">Payslips and reports</Link>}
              <Link href={`/clients/${user?.clientId}/runs`} className="btn-ghost">Full pay history</Link>
            </div>
          </section>
        </div>

        <aside className="space-y-4">
          {needDetails.length > 0 && (
            <div className="card border-amber-200 bg-amber-50 p-5">
              <h3 className="font-semibold text-amber-900">{needDetails.length} {needDetails.length === 1 ? "person is" : "people are"} missing details</h3>
              <p className="mt-1 text-sm text-amber-800">Fill them in before you send hours and payroll goes quicker.</p>
              <Link href={`/clients/${user?.clientId}/employees`} className="btn-primary mt-3 inline-flex">Add missing details</Link>
            </div>
          )}
          <div className="card p-5">
            <h3 className="font-semibold">We need from you</h3>
            {requests.length === 0 ? <p className="mt-2 text-sm text-slate-500">Nothing at the moment.</p> : (
              <ul className="mt-3 space-y-3">{requests.map((r) => (
                <li key={r.id} className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{r.body}
                  <div className="mt-2"><Link className="text-xs font-semibold text-brand-600" href={`/clients/${user?.clientId}/messages`}>Reply or upload</Link></div>
                </li>))}
              </ul>
            )}
          </div>
          {unpaid.length > 0 && (
            <div className="card p-5">
              <h3 className="font-semibold">Invoice</h3>
              {unpaid.slice(0, 2).map((i) => (
                <div key={i.id} className="mt-3 flex items-start justify-between gap-3 text-sm">
                  <div><div>{i.description || i.reference}</div><div className="text-xs text-slate-500">Due {date(i.dueDate)}</div></div>
                  <div className="text-right"><div className="font-semibold tabular-nums">{gbp(i.amount)}</div>{i.paymentUrl ? <a className="text-xs font-semibold text-brand-600" href={i.paymentUrl} target="_blank" rel="noreferrer">View and pay</a> : <Link className="text-xs font-semibold text-brand-600" href={`/clients/${user?.clientId}/invoices`}>View</Link>}</div>
                </div>
              ))}
            </div>
          )}
          <div className="card p-5">
            <h3 className="font-semibold">Latest message</h3>
            {latest ? <p className="mt-2 text-sm text-slate-600"><span className="font-medium text-ink">{latest.authorName}, {bureau()}:</span> {latest.body.length > 160 ? `${latest.body.slice(0, 160)}…` : latest.body}</p> : <p className="mt-2 text-sm text-slate-500">No messages yet.</p>}
            <Link className="mt-3 inline-block text-sm font-semibold text-brand-600" href={`/clients/${user?.clientId}/messages`}>{latest ? "Reply" : "Send a message"}</Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
