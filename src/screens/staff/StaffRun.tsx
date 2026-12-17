"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, dateTime, gbp } from "@/lib/api";
import { ReasonModal, Tabs } from "@/components/ui";
import { StarterSignOff } from "@/components/StarterSignOff";
import { PdfPages } from "@/components/StarterChecklist";
import { RereadFile } from "@/components/RereadFile";
import { Checklist, Documents, IssuesList, LinesTable, ReconciliationTable } from "@/components/runParts";
import { Messages } from "@/components/Messages";
import { readWorkbook } from "@/components/sheet";
import { Dropzone, Tick, dm, dueShort, payWhen, periodWord, timeLeft } from "@/components/journey";
import { ReportFormatError, mergePaymentSummaryPart2, parsePaymentSummaryPart1 } from "@/lib/engine/sageReports";
import { waitingOnClient } from "@/lib/engine/answers";

const STARTER_CODES = ["NOT_IN_MASTER", "BANK_UNVERIFIED"];
const LAYOUT_CODES = ["MAPPED_COLUMN_MISSING", "HEADER_NOT_FOUND"];
/** Items that always need checking one person at a time (phone check, starter details, minimum wage). */
const ONE_BY_ONE = ["BANK_UNVERIFIED", "NOT_IN_MASTER", "NMW_BREACH", "NMW_AGE_UNKNOWN"];
const KIND_LABEL: Record<string, string> = { MISSING_BANK: "have no bank details", MISSING_DOB: "have no date of birth", MISSING_NI: "have no NI number", BAD_NI: "have an NI number that looks wrong", BAD_BANK_FORMAT: "have bank details of the wrong length", EMPLOYEES_NOT_IN_FILE: "aren't in this payroll" };

const STAGES = ["Client data checked", "Must-fixes signed off", "Process in Sage", "Client approves", "Pay and close"];
const HEADINGS = ["With the client", "Sign off and approve", "Process in Sage", "Waiting for client approval", "Pay and close"];
function stageOf(run: any) {
  switch (run.status) {
    case "awaiting_data": case "client_fixing": return 0;
    case "bureau_review": return 1;
    case "approved_for_processing": case "processing": return 2;
    case "awaiting_client_approval": return run.clientApprovedAt ? 4 : 3;
    default: return 5;
  }
}

type TabKey = "issues" | "data" | "checklist" | "documents" | "messages" | "audit";

/** Bureau view of one pay run: one stage at a time, with the details a click away underneath. */
export function StaffRun({ d, reload }: { d: any; reload: () => Promise<void> }) {
  const { run, client, issues } = d;
  const stage = stageOf(run);
  const [tab, setTab] = useState<TabKey>("issues");
  const [checklist, setChecklist] = useState<any[]>([]);
  const [err, setErr] = useState("");
  const [modal, setModal] = useState<null | { issue: any; action: "accept" | "signoff" }>(null);
  useEffect(() => { api(`/runs/${run.id}/checklist`).then(setChecklist); }, [run.id, run.status, run.reconciliation, run.sageFileAt, run.clientApprovedAt]);
  const act = async (path: string, body: unknown = {}) => { setErr(""); try { await api(`/runs/${run.id}/${path}`, { json: body }); await reload(); } catch (e) { setErr((e as Error).message); } };
  const done = checklist.filter((i) => i.done).length;
  const todo = checklist.filter((i) => !i.done && i.mode !== "auto");
  const openCount = issues.filter((i: any) => i.status === "open" && i.severity !== "info").length;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/" className="text-sm font-semibold text-brand-600">Back to today</Link>
        <div className="eyebrow mt-3">{client.name} · {periodWord(client.config?.payFrequency)} {dm(run.periodStart)} to {dm(run.periodEnd)}{run.totals ? ` · ${run.totals.employees} people` : ""}</div>
        <h1 className="mt-1 text-[28px] font-bold tracking-tight">{stage < 5 ? HEADINGS[stage] : "Paid and closed"}</h1>
        <p className="text-sm text-slate-500">{payWhen(run.payDate)}{stage <= 3 && run.approveBy ? ` · client approval needed by ${dueShort(run.approveBy)}` : ""}</p>
      </div>

      <ol className="grid grid-cols-5 gap-2">
        {STAGES.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${i < stage ? "bg-emerald-600 text-white" : i === stage ? "bg-brand-600 text-white" : "bg-slate-200 text-slate-500"}`}>{i < stage ? <Tick /> : i + 1}</span>
            <span className={`text-sm ${i === stage ? "font-semibold text-ink" : "text-slate-500"}`}>{s}</span>
          </li>
        ))}
      </ol>
      {err && <div className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{err}</div>}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          {stage === 0 && <ClientStage d={d} reload={reload} />}
          {stage === 1 && <SignOffStage d={d} reload={reload} act={act} />}
          {stage === 2 && <SageStage d={d} reload={reload} act={act} />}
          {stage === 3 && (
            <div className="card p-6">
              <h2 className="font-semibold">Waiting for {client.name} to approve</h2>
              <p className="mt-1 text-sm text-slate-600">Sent for approval. Due {dueShort(run.approveBy)} ({timeLeft(run.approveBy)}). If they say something isn't right, it shows up in Messages and on Today.</p>
              <div className="mt-4 flex flex-wrap gap-2"><Link href={`/clients/${client.id}/messages`} className="btn-ghost">Message {client.name}</Link><button className="btn-ghost" onClick={() => act("recall")}>Take it back to add or change Sage's reports</button></div>
            </div>
          )}
          {stage === 4 && (
            <div className="card p-6">
              <h2 className="font-semibold">Approved by {run.clientApprovedBy}, {dateTime(run.clientApprovedAt)}</h2>
              <p className="mt-1 text-sm text-slate-600">Submit the bank payment, send the FPS, file the pension, then close. Closing rolls holiday balances forward.</p>
              {todo.length > 0 && <ul className="mt-3 space-y-1.5 text-sm">{todo.map((i) => <li key={i.id} className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />{i.text}</li>)}</ul>}
              <button className="btn-go btn-lg mt-5" onClick={() => act("complete")}>Close payroll</button>
              {todo.length > 0 && <p className="mt-2 text-xs text-slate-500">{todo.length} checklist step{todo.length > 1 ? "s are" : " is"} not ticked yet. Tick them in the checklist below.</p>}
            </div>
          )}
          {stage === 5 && <div className="card p-6"><h2 className="font-semibold">Closed</h2><p className="mt-1 text-sm text-slate-600">{payWhen(run.payDate, true)}. Everything is in the audit trail.</p></div>}
        </div>
        <aside className="space-y-4">
          <div className="card p-5">
            <div className="flex items-center justify-between"><h3 className="font-semibold">Processing checklist</h3><span className="text-sm tabular-nums text-slate-500">{done} of {checklist.length}</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${checklist.length ? (done / checklist.length) * 100 : 0}%` }} /></div>
            <p className="mt-2 text-xs text-slate-500">Paybase ticks what it did itself, with proof.</p>
            {todo.length > 0 && (<><div className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Still for you</div><ul className="mt-1.5 space-y-1 text-sm">{todo.slice(0, 5).map((i) => <li key={i.id}>{i.text}</li>)}</ul></>)}
            <button className="mt-3 text-sm font-semibold text-brand-600" onClick={() => setTab("checklist")}>Open full checklist</button>
          </div>
          {run.totals && (
            <div className="card p-5 text-sm">
              <h3 className="mb-2 font-semibold">This payroll</h3>
              <dl className="grid grid-cols-2 gap-y-1 tabular-nums">
                <dt className="text-slate-500">Gross</dt><dd className="text-right">{gbp(run.totals.gross)}</dd>
                <dt className="text-slate-500">Net pay</dt><dd className="text-right">{gbp(run.netPay)}</dd>
                <dt className="text-slate-500">Pension</dt><dd className="text-right">{gbp(run.pensionTotal)}</dd>
                <dt className="text-slate-500">Data version</dt><dd className="text-right">{run.version}</dd>
              </dl>
            </div>
          )}
        </aside>
      </div>

      {run.version > 0 && (
        <section className="space-y-4 pt-2">
          <Tabs<TabKey> value={tab} onChange={setTab} tabs={[
            { key: "issues", label: "Flagged items", badge: openCount },
            { key: "data", label: "Payroll data" },
            { key: "checklist", label: "Checklist and Sage outputs" },
            { key: "documents", label: "Documents" },
            { key: "messages", label: "Messages" },
            { key: "audit", label: "Audit trail" },
          ]} />
          {tab === "issues" && <IssuesList issues={issues} staff locked={!["client_fixing", "bureau_review"].includes(run.status)} onAction={(issue, action) => setModal({ issue, action })} onReopen={async (i) => { await api(`/issues/${i.id}/resolve`, { json: { action: "reopen" } }); await reload(); }} />}
          {tab === "data" && <LinesTable runId={run.id} />}
          {tab === "checklist" && <Checklist run={run} reload={reload} />}
          {tab === "documents" && <Documents run={run} docs={d.documents} staff reload={reload} />}
          {tab === "messages" && <Messages clientId={client.id} runId={run.id} />}
          {tab === "audit" && (
            <div className="card divide-y divide-slate-100">
              {d.audit.map((a: any) => <div key={a.id} className="flex justify-between gap-4 px-5 py-2.5 text-sm"><span>{a.action}</span><span className="shrink-0 text-slate-500">{a.actor} · {dateTime(a.at)}</span></div>)}
            </div>
          )}
        </section>
      )}
      {modal && modal.action === "signoff" && STARTER_CODES.includes(modal.issue.code) && <StarterSignOff issue={modal.issue} queue={d.issues.filter((i: any) => i.status === "open" && STARTER_CODES.includes(i.code))} onClose={() => setModal(null)} onDone={reload} />}
      {modal && !(modal.action === "signoff" && STARTER_CODES.includes(modal.issue.code)) && <ReasonModal title={modal.action === "signoff" ? "Bureau sign-off" : "Confirm this is correct"} help={`"${modal.issue.title}". Record why it is safe to proceed. This is the bureau's compliance record.`} cta={modal.action === "signoff" ? "Sign off" : "Confirm"} onClose={() => setModal(null)} onSubmit={async (reason) => { await api(`/issues/${modal.issue.id}/resolve`, { json: { action: modal.action, reason } }); await reload(); }} />}
    </div>
  );
}

function ClientStage({ d, reload }: { d: any; reload: () => Promise<void> }) {
  const { run, client, issues } = d;
  const [matching, setMatching] = useState(false);
  const relevant = issues.filter((i: any) => i.severity !== "info" && (waitingOnClient(i) || i.clientAnswer || (i.clearableBy === "client" && i.status !== "open")));
  const left = relevant.filter(waitingOnClient).length;
  return (
    <div className="card p-6">
      <h2 className="font-semibold">{run.status === "awaiting_data" ? `Waiting for ${client.name}'s hours` : `${client.name} is sorting flagged items: ${relevant.length - left} of ${relevant.length} done`}</h2>
      <p className="mt-1 text-sm text-slate-600">Hours due {dueShort(run.dataDueAt)} ({timeLeft(run.dataDueAt)}). Nothing for you to do unless they get stuck.</p>
      <div className="mt-4 flex flex-wrap gap-2"><Link href={`/clients/${client.id}/messages`} className="btn-ghost">Message {client.name}</Link>
        {run.sourceFileKey && <button className="btn-ghost" onClick={() => setMatching(true)}>Open their file and match columns</button>}</div>
      {matching && <RereadFile run={run} client={client} docs={d.documents} onClose={() => setMatching(false)} onDone={reload} />}
    </div>
  );
}

function SignOffStage({ d, reload, act }: { d: any; reload: () => Promise<void>; act: (p: string, b?: unknown) => Promise<void> }) {
  const { issues } = d;
  const [modal, setModal] = useState<any>(null);
  const [matching, setMatching] = useState(false);
  const [bulk, setBulk] = useState<null | { code: string; ids: string[]; n: number }>(null);
  const open = issues.filter((i: any) => i.status === "open" && i.severity !== "info");
  // Three or more of the same kind become one item with "Sign off all"; the per-person checks stay one by one.
  const byCode = new Map<string, any[]>();
  for (const i of open) byCode.set(i.code, [...(byCode.get(i.code) ?? []), i]);
  // Only items about people are grouped as "N people": a missing Sage code (one per heading) stays one item each.
  const grouped = [...byCode.entries()].filter(([code, l]) => l.length >= 3 && !ONE_BY_ONE.includes(code) && !LAYOUT_CODES.includes(code) && l.every((i: any) => i.employeeRef));
  const groupedCodes = new Set(grouped.map(([code]) => code));
  const singles = open.filter((i: any) => !groupedCodes.has(i.code));
  const nameOf = (i: any) => /\(([^)]+)\)/.exec(i.title)?.[1] ?? i.employeeRef ?? i.title;
  const answered = issues.filter((i: any) => i.clientAnswer);
  return (
    <>
      <div className="card p-6">
        <h2 className="font-semibold">{open.length ? `${open.length} item${open.length > 1 ? "s" : ""} for you to sign off` : "Nothing left to sign off"}</h2>
        <p className="mt-1 text-sm text-slate-600">The client has sent it. Each sign-off records who, when and why.</p>
        <div className="mt-4 space-y-3">
          {grouped.map(([code, l]) => (
            <div key={code} className="rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><div className="font-semibold">{l.length} people {KIND_LABEL[code] ?? `: ${l[0].title}`}</div>
                  <p className="mt-0.5 text-sm text-slate-600">{l[0].detail}</p>
                  <details className="mt-1 text-sm"><summary className="cursor-pointer text-slate-500">Show who</summary><p className="mt-1 text-slate-600">{l.map(nameOf).join(", ")}</p></details>
                  {l.some((i: any) => i.clientAnswer) && <p className="mt-2 text-sm text-brand-700">Client: {l.find((i: any) => i.clientAnswer).clientAnswer}</p>}
                </div>
                <button className="btn-primary" onClick={() => setBulk({ code, ids: l.map((i: any) => i.id), n: l.length })}>Sign off all {l.length}</button>
              </div>
            </div>
          ))}
          {singles.map((i: any) => (
            <div key={i.id} className="rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><div className="font-semibold">{i.title}</div><p className="mt-0.5 text-sm text-slate-600">{i.detail}</p>
                  {i.clientAnswer && <p className="mt-2 text-sm text-brand-700">Client: {i.clientAnswer} ({i.clientAnswerBy})</p>}
                </div>
                <div className="flex shrink-0 gap-2">
                  {LAYOUT_CODES.includes(i.code) && <button className="btn-primary" onClick={() => setMatching(true)}>Match columns</button>}
                  {!(LAYOUT_CODES.includes(i.code) && i.severity === "blocker") && <button className={LAYOUT_CODES.includes(i.code) ? "btn-ghost" : "btn-primary"} onClick={() => setModal(i)}>Sign off</button>}
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <button className="btn-go btn-lg" disabled={open.length > 0} onClick={() => act("approve")}>Approve for Sage</button>
          <button className="btn-ghost" onClick={() => act("return-to-client")}>Send back to client</button>
          {d.run.sourceFileKey && <button className="btn-ghost" onClick={() => setMatching(true)}>Open the client's file and match columns</button>}
        </div>
      </div>
      {answered.length > 0 && (
        <details className="card p-5 text-sm"><summary className="cursor-pointer font-semibold">What the client told us ({answered.length})</summary>
          <ul className="mt-2 space-y-1 text-slate-600">{answered.map((i: any) => <li key={i.id}><span className="text-ink">{i.title}:</span> {i.clientAnswer}, {i.clientAnswerBy}</li>)}</ul>
        </details>
      )}
      {bulk && <ReasonModal title={`Sign off all ${bulk.n}`} help={`${bulk.n} people ${KIND_LABEL[bulk.code] ?? "share this item"}. One reason is recorded against each of them in the audit trail, e.g. "New starters: bank details to be collected by phone before pay day".`} cta={`Sign off all ${bulk.n}`} onClose={() => setBulk(null)} onSubmit={async (reason) => { await api(`/runs/${d.run.id}/signoff-many`, { json: { ids: bulk.ids, reason } }); await reload(); }} />}
      {matching && <RereadFile run={d.run} client={d.client} docs={d.documents} onClose={() => setMatching(false)} onDone={reload} />}
      {modal && STARTER_CODES.includes(modal.code) && <StarterSignOff issue={modal} queue={issues.filter((i: any) => i.status === "open" && STARTER_CODES.includes(i.code))} onClose={() => setModal(null)} onDone={reload} />}
      {modal && !STARTER_CODES.includes(modal.code) && <ReasonModal title="Bureau sign-off" help={["BANK_UNVERIFIED", "NOT_IN_MASTER"].includes(modal.code) ? `"${modal.title}". Call the employee on a number you already hold and confirm the sort code and account number. Signing off records you as the person who verified them.` : `"${modal.title}". Record why it is safe to proceed. This is the bureau's compliance record.`} cta="Sign off" onClose={() => setModal(null)} onSubmit={async (reason) => { await api(`/issues/${modal.id}/resolve`, { json: { action: "signoff", reason } }); await reload(); }} />}
    </>
  );
}

/** Process in Sage: download the import, run Sage, drop its reports back in. Sending for approval unlocks when it ties. */
function SageStage({ d, reload, act }: { d: any; reload: () => Promise<void>; act: (p: string, b?: unknown) => Promise<void> }) {
  const { run, client } = d;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string[]>([]);
  const [force, setForce] = useState(false);
  const rec = run.reconciliation;
  const bad = rec ? rec.rows.filter((r: any) => r.statuses.some((s: string) => s !== "ok" && s !== "pension_refund")).length + rec.unmatchedBankPayments.length : 0;
  // A bank file the bank may reject (lost leading zeros, wrong total) stops the payroll like a Sage difference does.
  const bankErrors = (run.bankCheck ?? []).filter((b: any) => b.level === "error");
  const clean = !!rec?.ok && bankErrors.length === 0;

  const [dlErr, setDlErr] = useState("");
  const [view, setView] = useState<string | null>(null);
  const reports = (d.documents ?? []).filter((x: any) => x.kind === "report");
  const [dlNote, setDlNote] = useState("");
  const [force2, setForce2] = useState(false);
  const [matching, setMatching] = useState(false);
  // Fetch first so a problem shows here in plain words, not as a raw error page.
  const [needsReason, setNeedsReason] = useState(false);
  const download = async (reason?: string) => {
    setDlErr("");
    const r = await fetch(`/api/runs/${run.id}/sage.csv${reason ? `?reason=${encodeURIComponent(reason)}` : ""}`);
    if (!r.ok) { const j = (await r.json().catch(() => ({}))) as { error?: string; needsReason?: boolean }; setDlErr(j.error ?? "The Sage file couldn't be made."); setNeedsReason(!!j.needsReason); return; }
    setNeedsReason(false);
    const name = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "SAGE_IMPORT.csv";
    const note = r.headers.get("X-Sage-Note"); setDlNote(note ? decodeURIComponent(note) : "");
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
    await reload();
  };
  const downloadDeductions = async () => {
    setDlErr("");
    const r = await fetch(`/api/runs/${run.id}/sage-deductions.csv`);
    if (!r.ok) { const j = (await r.json().catch(() => ({}))) as { error?: string }; setDlErr(j.error ?? "The deductions file couldn't be made."); return; }
    const name = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "SAGE_DEDUCTIONS.csv";
    const url = URL.createObjectURL(await r.blob());
    const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
  };
  const drop = async (files: File[]) => {
    setBusy(true); setMsg([]);
    const notes: string[] = [];
    try {
      // Work out which file is which from its contents, so staff can drop them in any order.
      let part1: ReturnType<typeof parsePaymentSummaryPart1> | null = null;
      const rest: { f: File; data: any }[] = [];
      // PDFs (payslips, the payment report as Sage prints it) go to the client with the approval request.
      const forClient: File[] = files.filter((f) => /\.pdf$/i.test(f.name));
      for (const f of files) {
        if (/\.pdf$/i.test(f.name)) continue;
        if (/\.xls$/i.test(f.name)) { notes.push(`${f.name} is an old-style Excel file (.xls). In Sage or Excel, save it as .xlsx or CSV and add it again.`); continue; }
        let data: any[][];
        try { data = (await readWorkbook(f)).sheets[0].data; }
        catch { notes.push(`${f.name} couldn't be opened. If it was opened and saved in Excel, export it from Sage again, or save it as CSV and add it again.`); continue; }
        // Our own import file dropped back in: say what goes where.
        if ((data[0] ?? []).map((x: unknown) => String(x ?? "").trim().toLowerCase()).join(",") === "employee reference,payment reference,hours,rate") {
          notes.push(`${f.name} is the file that goes into Sage (step a). Here, drop what comes out of Sage after the payroll is run: the Payment Summary Part 1 report and the payslips and payment report PDFs.`);
          continue;
        }
        if (!part1) {
          try { part1 = parsePaymentSummaryPart1(data as any); notes.push(`${f.name}: Payment Summary Part 1, ${part1.length} people`); forClient.push(f); continue; }
          catch (e) { if (!(e instanceof ReportFormatError)) throw e; }
        }
        rest.push({ f, data });
      }
      const banks: File[] = [];
      let rows = part1;
      for (const o of rest) {
        try {
          if (!rows) throw new ReportFormatError("no part 1");
          const m = mergePaymentSummaryPart2(rows, o.data); rows = m.rows; notes.push(`${o.f.name}: Payment Summary Part 2`);
          if (m.unmatched.length) notes.push(`Part 2 has people not in Part 1: ${m.unmatched.join(", ")}`);
        } catch {
          if (/\.(csv|txt)$/i.test(o.f.name)) banks.push(o.f); else notes.push(`${o.f.name}: not a report we recognise, skipped`);
        }
      }
      if (rows) await api(`/runs/${run.id}/sage-summary`, { json: { rows, fileName: files.map((f) => f.name).join(", ") } });
      for (const f of forClient) {
        const fd = new FormData(); fd.append("file", f); fd.append("kind", "report"); fd.append("visibleToClient", "false");
        await api(`/runs/${run.id}/documents`, { method: "POST", body: fd });
        notes.push(`${f.name}: ${/\.pdf$/i.test(f.name) ? "saved" : "also saved"} for the client. They see it when you send the payroll for approval.`);
      }
      for (const b of banks) {
        const fd = new FormData(); fd.append("bankFile", b);
        const r = await fetch(`/api/runs/${run.id}/outputs`, { method: "POST", body: fd });
        if (!r.ok) throw new Error(`${b.name}: ${((await r.json().catch(() => ({}))) as { error?: string }).error ?? "upload failed"}`);
        notes.push(`${b.name}: bank payment file`);
      }
      await reload();
    } catch (e) { notes.push((e as Error).message); } finally { setMsg(notes); setBusy(false); }
  };

  return (
    <>
      <div className="card p-6">
        <div className="eyebrow">a.</div>
        <h2 className="font-semibold">Download the Sage import</h2>
        <p className="mt-1 text-sm text-slate-600">{run.totals ? `${run.totals.employees} people, ` : ""}{gbp(run.totals?.gross)}. Plain numbers, ready for Sage 50.</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button className="btn-primary" disabled={busy} onClick={() => download()}>Download file</button>
          {run.totals?.deductions ? <button className="btn-ghost" disabled={busy} onClick={downloadDeductions}>Download deductions file ({gbp(run.totals.deductions)})</button> : null}
          {run.sageFileAt && <span className="text-sm text-emerald-700">Downloaded {dateTime(run.sageFileAt)}</span>}
        </div>
        {dlErr && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{dlErr}</p>}
        {needsReason && <button className="mt-2 text-sm font-semibold text-brand-600 underline" onClick={() => setForce2(true)}>Download anyway, with a reason</button>}
        {force2 && <ReasonModal title="Download the Sage file anyway" help="The file doesn't add up to the approved gross by more than rounding. Record why it's right to go ahead. This goes in the audit trail." cta="Download" onClose={() => setForce2(false)} onSubmit={async (reason) => { await download(reason); }} />}
        {dlNote && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{dlNote}</p>}
        {["approved_for_processing", "processing"].includes(run.status) && !rec && run.sourceFileKey && <button className="mt-3 text-sm font-semibold text-brand-600 underline" onClick={() => setMatching(true)}>Something missing? Open the client's file and match columns again</button>}
        {matching && <RereadFile run={run} client={client} docs={d.documents} onClose={() => setMatching(false)} onDone={reload} />}
      </div>
      <div className="card p-6">
        <div className="eyebrow">b.</div>
        <h2 className="font-semibold">In Sage</h2>
        <p className="mt-1 text-sm text-slate-600">Import payments, process the payroll, then export Payment Summary parts 1 and 2 and the bank file, plus the payslips and payment report PDFs for the client. Save them straight from Sage, without opening them in Excel.</p>
      </div>
      <div className="card p-6">
        <div className="eyebrow">c.</div>
        <h2 className="mb-3 font-semibold">Drop Sage's reports here</h2>
        <Dropzone multiple accept=".xlsx,.xls,.csv,.txt,.pdf" onFiles={drop} button={busy ? undefined : "Choose files"} title={busy ? "Checking every person…" : "Drag Sage's files here, or press Choose files"} hint="Payment Summary Part 1 (spreadsheet), Part 2, the bank file, and the PDFs the client signs off: payslips and the payment report" />
        {msg.length > 0 && <ul className="mt-3 space-y-1 rounded-lg bg-slate-50 px-3 py-2 text-sm text-ink">{msg.map((m, k) => <li key={k}>{m}</li>)}</ul>}
        {rec && (
          <div className={`mt-4 rounded-xl p-4 text-sm ${clean ? "bg-emerald-50 text-emerald-900" : bankErrors.length ? "bg-rose-50 text-rose-900" : "bg-amber-50 text-amber-900"}`}>
            <div className="font-semibold">{bad ? `${bad} difference${bad > 1 ? "s" : ""} between Sage and what the client approved` : rec.ok ? `All ${rec.rows.length} people match, to the penny` : "Sage's take-home doesn't match the bank file"}</div>
            {bankErrors.length > 0 && <div className="mt-1 font-semibold">The bank file has problems and must be fixed before it goes to the bank. Export it from Sage again without opening it in Excel, then drop it here.</div>}
            <div className="mt-1 tabular-nums">Approved gross {gbp(rec.totals.approvedGross)} {rec.totals.approvedGross === rec.totals.sageGross ? "=" : "≠"} Sage gross {gbp(rec.totals.sageGross)}</div>
            {rec.totals.bankTotal !== null && <div className="tabular-nums">Sage take-home {gbp(rec.totals.sageNet)} {rec.totals.sageNet === rec.totals.bankTotal ? "=" : "≠"} bank file {gbp(rec.totals.bankTotal)}</div>}
            {rec.totals.bankTotal === null && <div>No bank file yet: drop it to check every payment.</div>}
            {run.bankCheck?.filter((b: any) => b.level !== "ok").map((b: any, k: number) => <div key={k}>{b.level === "error" ? "✗ " : ""}{b.message}</div>)}
          </div>
        )}
      </div>
      <div className="card p-6">
        <div className="eyebrow">d.</div>
        <h2 className="font-semibold">Review, then send to {client.name} for final sign-off</h2>
        <p className="mt-1 text-sm text-slate-600">This is what {client.name} will check: Sage's figures and the reports below. Nothing needs opening.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <Fig2 label="People" value={String(run.totals?.employees ?? "–")} />
          <Fig2 label="Gross the client sent" value={gbp(run.totals?.gross)} />
          <Fig2 label="Sage gross" value={rec ? gbp(rec.totals.sageGross) : "No report yet"} tone={rec ? (rec.totals.sageGross === rec.totals.approvedGross ? "ok" : "warn") : undefined} />
          <Fig2 label="Sage take-home pay" value={rec ? gbp(rec.totals.sageNet) : "No report yet"} />
        </div>
        {rec && <div className="mt-4"><ReconciliationTable recon={rec} /></div>}
        {reports.length > 0 ? (
          <div className="mt-4 space-y-2">
            <div className="text-sm font-semibold">Reports {client.name} will see</div>
            <div className="flex flex-wrap gap-2">{reports.map((doc: any) => <button key={doc.id} className={`pill ${view === doc.id ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-700"}`} onClick={() => setView(view === doc.id ? null : doc.id)}>{doc.name}</button>)}</div>
            {view && reports.find((x: any) => x.id === view && /\.pdf$/i.test(x.name)) && <div className="max-h-[70vh] overflow-y-auto rounded-xl bg-slate-100 p-3"><PdfPages key={view} src={`/api/documents/${view}?inline=1`} /></div>}
            {view && !reports.find((x: any) => x.id === view && /\.pdf$/i.test(x.name)) && <p className="text-sm text-slate-500">Spreadsheet: its figures are in the table above.</p>}
          </div>
        ) : <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">No payslips or payment report yet. Drop them in box c to show them here and to {client.name}.</p>}
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
          <button className="btn-go btn-lg" onClick={() => (clean ? act("send-for-approval") : setForce(true))}>Send to {client.name} for final sign-off</button>
          <span className="text-sm text-slate-600">{clean ? "Sage and the bank file match to the penny." : bankErrors.length ? "The bank file has problems, so you'll be asked for a reason." : rec ? "Sage doesn't match exactly, so you'll be asked for a reason." : "No Sage reports yet, so you'll be asked for a reason (fine for a demo)."}</span>
        </div>
      </div>
      {force && <ReasonModal title="Send without a clean match" help={bankErrors.length ? `The bank file has problems: ${bankErrors.map((b: any) => b.message).join(" ")} Record why it's still right to send it. This goes in the audit trail.` : rec ? "Sage doesn't match what the client approved. Record why it's still right to send it. This goes in the audit trail." : "No Sage reports have been checked, so the client gets no payslips or payment report to review. Record why (for example \"Demo without Sage\"). This goes in the audit trail."} cta="Send for approval" onClose={() => setForce(false)} onSubmit={async (reason) => { await api(`/runs/${run.id}/send-for-approval`, { json: { force: true, reason } }); await reload(); }} />}
    </>
  );
}

function Fig2({ label, value, tone }: { label: string; value: string; tone?: "ok" | "warn" }) {
  return (
    <div className={`rounded-xl border p-3 ${tone === "ok" ? "border-emerald-200 bg-emerald-50" : tone === "warn" ? "border-amber-200 bg-amber-50" : "border-slate-200"}`}>
      <div className="text-xs text-slate-500">{label}</div><div className="mt-0.5 font-semibold tabular-nums">{value}</div>
    </div>
  );
}
