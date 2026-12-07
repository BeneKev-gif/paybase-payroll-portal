import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, date, dateTime, gbp } from "../api";
import { useSession } from "../session";
import { Empty, ReasonModal, Severity, Stat, StatusPill, Stepper, Tabs } from "../components/ui";
import { UploadPanel } from "../components/Upload";
import { Messages } from "../components/Messages";
import { readWorkbook } from "../components/sheet";
import { mergePaymentSummaryPart2, parsePaymentSummaryPart1 } from "../../engine/sageReports";

type TabKey = "issues" | "data" | "checklist" | "documents" | "messages" | "audit";

export function RunPage() {
  const { id } = useParams();
  const { user } = useSession();
  const staff = user?.role === "staff";
  const [d, setD] = useState<any>(null);
  const [tab, setTab] = useState<TabKey>("issues");
  const [modal, setModal] = useState<null | { issue: any; action: "accept" | "signoff" }>(null);
  const [err, setErr] = useState("");
  const [showUpload, setShowUpload] = useState(false);
  const load = () => api(`/runs/${id}`).then(setD);
  useEffect(() => { load(); }, [id]);
  if (!d) return null;
  const { run, client, issues } = d;
  const open = issues.filter((i: any) => i.status === "open");
  const openNeedingClient = open.filter((i: any) => i.clearableBy === "client" && i.severity !== "info");
  const openBlockers = open.filter((i: any) => i.severity === "blocker");
  const t = run.totals;
  const act = async (path: string, body: unknown = {}) => { setErr(""); try { await api(`/runs/${id}/${path}`, { json: body }); await load(); } catch (e) { setErr((e as Error).message); } };
  const canUpload = ["awaiting_data", "client_fixing", "bureau_review"].includes(run.status);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {staff && <Link to={`/clients/${client.id}`} className="text-sm font-semibold text-brand-600">← {client.name}</Link>}
          <h1 className="text-2xl font-bold">{run.label}</h1>
          <p className="text-sm text-slate-500">Period {date(run.periodStart)} to {date(run.periodEnd)} · pay date <strong>{date(run.payDate)}</strong>{run.sourceFileName && <> · data: {run.sourceFileName} (version {run.version})</>}</p>
        </div>
        <StatusPill status={run.status} />
      </div>

      <div className="card p-6"><Stepper status={run.status} audience={staff ? "staff" : "client"} /></div>

      {err && <div className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{err}</div>}

      {run.status === "awaiting_data" && <UploadPanel runId={run.id} onDone={load} />}

      {t && (
        <div className="grid gap-4 md:grid-cols-5">
          <Stat label="Employees" value={t.employees} hint={`${t.lines} lines`} />
          <Stat label="Gross pay" value={gbp(t.gross)} hint={t.clientStatedGross != null ? `Your total ${gbp(t.clientStatedGross)}` : undefined} />
          <Stat label="Basic and holiday" value={gbp(t.basicPay + t.holidayPay)} hint={`Holiday ${gbp(t.holidayPay)}`} />
          <Stat label="Tronc and tips" value={gbp(t.tronc + t.tips)} />
          <Stat label="Open items" value={<span className={open.length ? "text-amber-600" : "text-emerald-600"}>{open.length}</span>} hint={openBlockers.length ? `${openBlockers.length} must be fixed` : "No blockers"} />
        </div>
      )}

      {/* Action bar */}
      {run.version > 0 && (
        <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="text-sm text-slate-600">
            {run.status === "client_fixing" && !staff && (openNeedingClient.length ? `${openNeedingClient.length} item(s) need you to fix the data or confirm they are right.` : "All your items are fixed or confirmed. You can send the payroll to us.")}
            {run.status === "client_fixing" && staff && `Client is reviewing. ${openNeedingClient.length} client item(s) open, ${openBlockers.filter((i: any) => i.clearableBy === "bureau").length} bureau sign-off(s) needed.`}
            {run.status === "bureau_review" && (staff ? `Sign off ${open.filter((i: any) => i.severity !== "info").length} remaining item(s), then approve.` : "Thanks. We are checking your payroll now.")}
            {run.status === "approved_for_processing" && (staff ? "Approved. Download the Sage import file." : "Approved and queued for processing.")}
            {run.status === "processing" && (staff ? "Run the payroll in Sage, then record net pay and upload the bank file below." : "We are processing your payroll.")}
            {run.status === "awaiting_client_approval" && (staff ? (run.clientApprovedAt ? `Approved by ${run.clientApprovedBy} ${dateTime(run.clientApprovedAt)}.` : "Waiting for the client to approve the reports.") : run.clientApprovedAt ? "Thank you, approved." : "Your payroll reports are ready. Please check them under Documents and approve.")}
            {run.status === "completed" && "This payroll is complete."}
          </div>
          <div className="flex flex-wrap gap-2">
            {canUpload && run.version > 0 && <button className="btn-ghost" onClick={() => setShowUpload(!showUpload)}>Upload corrected file</button>}
            {run.status === "client_fixing" && <button className="btn-primary" disabled={openNeedingClient.length > 0} onClick={() => act("submit")}>Run final payroll</button>}
            {staff && run.status === "bureau_review" && <><button className="btn-ghost" onClick={() => act("return-to-client")}>Return to client</button><button className="btn-primary" disabled={open.some((i: any) => i.severity !== "info")} onClick={() => act("approve")}>Approve for processing</button></>}
            {staff && ["approved_for_processing", "processing", "awaiting_client_approval", "completed"].includes(run.status) && <a className="btn-primary" href={`/api/runs/${run.id}/sage.csv`} onClick={() => setTimeout(load, 800)}>Download Sage import</a>}
            {staff && run.status === "processing" && <button className="btn-ghost" onClick={() => act("send-for-approval")}>Send reports to client</button>}
            {!staff && run.status === "awaiting_client_approval" && !run.clientApprovedAt && <button className="btn-primary" onClick={() => act("client-approve")}>Approve payroll</button>}
            {staff && run.status === "awaiting_client_approval" && <button className="btn-primary" disabled={!run.clientApprovedAt} onClick={() => act("complete")}>Mark complete</button>}
          </div>
        </div>
      )}
      {showUpload && <div className="card p-4"><UploadPanel compact runId={run.id} onDone={() => { setShowUpload(false); load(); }} /></div>}

      {run.version > 0 && (
        <>
          <Tabs<TabKey> value={tab} onChange={setTab} tabs={[
            { key: "issues", label: "Test run results", badge: open.filter((i: any) => i.severity !== "info").length },
            { key: "data", label: "Payroll data" },
            ...(staff ? [{ key: "checklist" as TabKey, label: "Processing checklist" }] : []),
            { key: "documents", label: "Documents" },
            { key: "messages", label: "Messages" },
            { key: "audit", label: "Audit trail" },
          ]} />
          {tab === "issues" && <IssuesList issues={issues} staff={staff} locked={!["client_fixing", "bureau_review"].includes(run.status)} onAction={(issue, action) => setModal({ issue, action })} onReopen={async (i) => { await api(`/issues/${i.id}/resolve`, { json: { action: "reopen" } }); load(); }} />}
          {tab === "data" && <LinesTable runId={run.id} />}
          {tab === "checklist" && staff && <Checklist run={run} reload={load} />}
          {tab === "documents" && <Documents run={run} docs={d.documents} staff={staff} reload={load} />}
          {tab === "messages" && <Messages clientId={client.id} runId={run.id} />}
          {tab === "audit" && (
            <div className="card divide-y divide-slate-100">
              {d.audit.map((a: any) => <div key={a.id} className="flex justify-between gap-4 px-5 py-2.5 text-sm"><span>{a.action}</span><span className="shrink-0 text-slate-500">{a.actor} · {dateTime(a.at)}</span></div>)}
            </div>
          )}
        </>
      )}
      {modal && (
        <ReasonModal
          title={modal.action === "accept" ? "Confirm this is correct" : "Bureau sign-off"}
          help={modal.action === "accept" ? `"${modal.issue.title}". Tell us why this is right. Your name, the time and your reason are recorded.` : `"${modal.issue.title}". Record why it is safe to proceed. This is the bureau's compliance record.`}
          cta={modal.action === "accept" ? "Confirm" : "Sign off"}
          onClose={() => setModal(null)}
          onSubmit={async (reason) => { await api(`/issues/${modal.issue.id}/resolve`, { json: { action: modal.action, reason } }); await load(); }}
        />
      )}
    </div>
  );
}

function IssuesList({ issues, staff, locked, onAction, onReopen }: { issues: any[]; staff: boolean; locked: boolean; onAction: (i: any, a: "accept" | "signoff") => void; onReopen: (i: any) => void }) {
  const [show, setShow] = useState<"open" | "done">("open");
  const list = issues.filter((i) => (show === "open" ? i.status === "open" : i.status !== "open"));
  const order = { blocker: 0, warning: 1, info: 2 } as Record<string, number>;
  list.sort((a, b) => order[a.severity] - order[b.severity]);
  return (
    <div className="space-y-3">
      <div className="flex gap-2 text-sm">
        <button className={`pill ${show === "open" ? "bg-ink text-white" : "bg-slate-100"}`} onClick={() => setShow("open")}>Open ({issues.filter((i) => i.status === "open").length})</button>
        <button className={`pill ${show === "done" ? "bg-ink text-white" : "bg-slate-100"}`} onClick={() => setShow("done")}>Resolved ({issues.filter((i) => i.status !== "open").length})</button>
      </div>
      {list.length === 0 && <Empty>{show === "open" ? "Nothing open. 🎉" : "Nothing resolved yet."}</Empty>}
      {list.map((i) => (
        <div key={i.id} className={`card flex items-start justify-between gap-4 p-4 ${i.severity === "blocker" && i.status === "open" ? "ring-rose-200" : ""}`}>
          <div className="min-w-0">
            <div className="flex items-center gap-2"><Severity s={i.severity} /><span className="font-semibold">{i.title}</span></div>
            <p className="mt-1 text-sm text-slate-600">{i.detail}</p>
            {i.rowNumbers?.length > 0 && <p className="mt-1 text-xs text-slate-400">Spreadsheet row {i.rowNumbers.join(", ")}</p>}
            {i.status !== "open" && <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800"><strong>{i.status === "signed_off" ? "Signed off" : "Confirmed"}</strong> by {i.resolvedBy}, {dateTime(i.resolvedAt)}: “{i.resolution}”</p>}
            {i.status === "open" && i.clearableBy === "bureau" && !staff && <p className="mt-2 text-xs font-medium text-rose-700">{["BAD_BANK_FORMAT", "MISSING_BANK", "NOT_IN_MASTER"].includes(i.code) ? "Send us the correct details in Messages. We verify employee and bank details before they are used." : "Fix the data and upload a corrected file, or message us. Only the bureau can sign this off."}</p>}
          </div>
          {!locked && (
            <div className="flex shrink-0 gap-2">
              {i.status === "open" && i.severity !== "info" && i.clearableBy === "client" && i.severity !== "blocker" && <button className="btn-ghost" onClick={() => onAction(i, "accept")}>This is correct</button>}
              {i.status === "open" && staff && i.severity !== "info" && <button className="btn-primary" onClick={() => onAction(i, "signoff")}>Sign off</button>}
              {i.status !== "open" && (staff || i.resolvedBy?.includes("(client)")) && <button className="text-xs text-slate-500 underline" onClick={() => onReopen(i)}>Reopen</button>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function LinesTable({ runId }: { runId: string }) {
  const [lines, setLines] = useState<any[]>([]);
  useEffect(() => { api(`/runs/${runId}/lines`).then(setLines); }, [runId]);
  return (
    <div className="card overflow-x-auto">
      <table className="w-full whitespace-nowrap">
        <thead className="bg-slate-50"><tr>{["Row", "Emp", "Name", "Site", "Basic hrs", "Rate", "Holiday hrs", "Hol rate", "Tronc", "Tips", "SSP"].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">
          {lines.map((l) => (
            <tr key={l.rowNumber}>
              <td className="td text-slate-400">{l.rowNumber}</td><td className="td font-medium">{l.employeeRef}</td><td className="td">{l.forename} {l.surname}</td>
              <td className="td"><span className="pill bg-slate-100">{l.site}</span></td>
              <td className="td">{l.basicHours || ""}</td><td className="td">{l.basicRate ? gbp(l.basicRate) : ""}</td><td className="td">{l.holidayHours || ""}</td><td className="td">{l.holidayHours ? gbp(l.holidayRate) : ""}</td>
              <td className="td">{l.tronc ? gbp(l.tronc) : ""}</td><td className="td">{l.tips ? gbp(l.tips) : ""}</td><td className="td">{l.ssp ? gbp(l.ssp) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Checklist({ run, reload }: { run: any; reload: () => void }) {
  const [items, setItems] = useState<any[]>([]);
  const [net, setNet] = useState(run.netPay ?? "");
  const [pension, setPension] = useState(run.pensionTotal ?? "");
  const [bank, setBank] = useState<File | null>(null);
  const [part1, setPart1] = useState<File | null>(null);
  const [part2, setPart2] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const load = () => api(`/runs/${run.id}/checklist`).then(setItems);
  useEffect(() => { load(); }, [run.id, run.status, run.netPay, run.bankCheck, run.reconciliation]);
  async function saveOutputs() {
    setBusy(true); setMsg("");
    try {
      if (part1) {
        const rows1 = parsePaymentSummaryPart1((await readWorkbook(part1)).sheets[0].data);
        const merged = part2 ? mergePaymentSummaryPart2(rows1, (await readWorkbook(part2)).sheets[0].data) : { rows: rows1, unmatched: [] };
        if (merged.unmatched.length) setMsg(`Part 2 has employees not in Part 1: ${merged.unmatched.join(", ")}`);
        await api(`/runs/${run.id}/sage-summary`, { json: { rows: merged.rows, fileName: part1.name } });
      }
      if (bank || net !== (run.netPay ?? "") || pension !== (run.pensionTotal ?? "")) {
        const fd = new FormData();
        if (!part1 && net) fd.append("netPay", String(net));
        if (!part1 && pension) fd.append("pensionTotal", String(pension));
        if (bank) fd.append("bankFile", bank);
        const r = await fetch(`/api/runs/${run.id}/outputs`, { method: "POST", body: fd });
        if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Upload failed");
      }
      setPart1(null); setPart2(null); setBank(null);
      reload(); load();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  }
  const sections = [...new Set(items.map((i) => i.section))];
  const done = items.filter((i) => i.done).length;
  return (
    <div className="space-y-6">
    {run.reconciliation && <ReconciliationTable recon={run.reconciliation} />}
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <div className="flex items-center justify-between">
          <div className="text-sm text-slate-600"><strong>{done}</strong> of {items.length} steps complete. <span className="pill ml-2 bg-brand-50 text-brand-700">Auto</span> steps are verified by the portal. Others are ticked by a named person.</div>
          <a className="btn-ghost" href="#" onClick={(e) => { e.preventDefault(); window.print(); }}>Print</a>
        </div>
        {sections.map((s) => (
          <div key={s} className="card overflow-hidden">
            <div className="bg-slate-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{s}</div>
            {items.filter((i) => i.section === s).map((i) => (
              <div key={i.id} className="flex items-start gap-3 border-t border-slate-100 px-4 py-3">
                {i.mode === "auto"
                  ? <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${i.done ? "bg-emerald-500 text-white" : "bg-slate-200 text-slate-400"}`}>{i.done ? "✓" : "…"}</span>
                  : <input type="checkbox" className="mt-1 h-4 w-4 accent-emerald-600" checked={i.done}
                      onChange={async (e) => { await api(`/runs/${run.id}/checklist/${i.id}`, { json: { done: e.target.checked } }); load(); }} />}
                <div className="min-w-0 flex-1">
                  <div className="text-sm">{i.text} {i.mode === "auto" && <span className="pill ml-1 bg-brand-50 text-brand-700">Auto</span>}</div>
                  {(i.by || i.evidence) && <div className="text-xs text-slate-500">{i.by}{i.by && i.evidence ? " · " : ""}{i.evidence}</div>}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="space-y-4">
        <div className="card space-y-3 p-5">
          <h3 className="font-semibold">Sage outputs</h3>
          <p className="text-xs text-slate-500">After running the payroll in Sage, upload its reports straight from Sage (not re-saved in Excel). The portal fills net pay and pension and ties every employee from the approved data to Sage to the bank file.</p>
          <div><label className="label">Payment Summary Part 1 (xlsx)</label><input type="file" accept=".xlsx,.csv" className="text-sm" onChange={(e) => setPart1(e.target.files?.[0] ?? null)} /></div>
          <div><label className="label">Payment Summary Part 2 (optional, adds employer NI and pension)</label><input type="file" accept=".xlsx,.csv" className="text-sm" onChange={(e) => setPart2(e.target.files?.[0] ?? null)} /></div>
          <div><label className="label">Bank payment file (CSV, either layout)</label><input type="file" accept=".csv,.txt" className="text-sm" onChange={(e) => setBank(e.target.files?.[0] ?? null)} /></div>
          <details className="text-sm">
            <summary className="cursor-pointer text-xs text-slate-500">Enter net pay and pension by hand instead</summary>
            <div className="mt-2 space-y-2">
              <div><label className="label">Net pay from Sage</label><input className="input" value={net} onChange={(e) => setNet(e.target.value)} inputMode="decimal" /></div>
              <div><label className="label">Pension total</label><input className="input" value={pension} onChange={(e) => setPension(e.target.value)} inputMode="decimal" /></div>
            </div>
          </details>
          <button className="btn-primary w-full" disabled={busy} onClick={saveOutputs}>{busy ? "Reconciling…" : "Save and reconcile"}</button>
          {msg && <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">{msg}</div>}
          {run.bankCheck && (
            <ul className="space-y-1.5 pt-2">
              {run.bankCheck.map((b: any, k: number) => <li key={k} className={`rounded-lg px-3 py-2 text-xs ${b.level === "ok" ? "bg-emerald-50 text-emerald-800" : b.level === "warning" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-800"}`}>{b.level === "ok" ? "✓ " : "⚠ "}{b.message}</li>)}
            </ul>
          )}
        </div>
        <div className="card p-5 text-sm">
          <h3 className="mb-2 font-semibold">Run totals</h3>
          <dl className="grid grid-cols-2 gap-y-1 tabular-nums">
            <dt className="text-slate-500">Gross</dt><dd className="text-right">{gbp(run.totals?.gross)}</dd>
            <dt className="text-slate-500">Net pay</dt><dd className="text-right">{gbp(run.netPay)}</dd>
            <dt className="text-slate-500">Pension</dt><dd className="text-right">{gbp(run.pensionTotal)}</dd>
            <dt className="text-slate-500">Employees</dt><dd className="text-right">{run.totals?.employees}</dd>
            {run.reconciliation && <>
              <dt className="text-slate-500">PAYE</dt><dd className="text-right">{gbp(run.reconciliation.totals.paye)}</dd>
              <dt className="text-slate-500">Employee NI</dt><dd className="text-right">{gbp(run.reconciliation.totals.employeeNic)}</dd>
              <dt className="text-slate-500">Employer NI</dt><dd className="text-right">{gbp(run.reconciliation.totals.employerNic)}</dd>
            </>}
          </dl>
        </div>
      </div>
    </div>
    </div>
  );
}

const RECON_LABEL: Record<string, string> = {
  ok: "Matches", gross_differs: "Gross differs from approved data", not_in_sage: "Approved but not paid in Sage", not_in_approved: "Paid in Sage but not in approved data",
  net_differs: "Bank amount differs from Sage net", no_bank_payment: "No bank payment found",
};

/** Employee-by-employee tie-out: approved data, Sage gross, Sage net, bank file. Problems first. */
function ReconciliationTable({ recon }: { recon: any }) {
  const [all, setAll] = useState(false);
  const bad = recon.rows.filter((r: any) => r.statuses[0] !== "ok");
  const shown = all ? [...bad, ...recon.rows.filter((r: any) => r.statuses[0] === "ok")] : bad;
  const t = recon.totals;
  return (
    <div className="card overflow-hidden">
      <div className={`flex flex-wrap items-center justify-between gap-3 px-5 py-4 ${recon.ok ? "bg-emerald-50" : "bg-amber-50"}`}>
        <div>
          <div className="font-semibold">{recon.ok ? `All ${recon.rows.length} employees reconcile` : `${bad.length + recon.unmatchedBankPayments.length} item(s) to resolve`}</div>
          <div className="text-xs text-slate-600 tabular-nums">Approved gross {gbp(t.approvedGross)} · Sage gross {gbp(t.sageGross)} · Sage net {gbp(t.sageNet)}{t.bankTotal !== null && <> · Bank file {gbp(t.bankTotal)}</>}</div>
        </div>
        <button className="btn-ghost text-xs" onClick={() => setAll(!all)}>{all ? "Show problems only" : "Show all employees"}</button>
      </div>
      {shown.length > 0 && (
        <table className="w-full text-sm">
          <thead><tr><th className="th">Ref</th><th className="th">Name</th><th className="th text-right">Approved gross</th><th className="th text-right">Sage gross</th><th className="th text-right">Sage net</th><th className="th text-right">Bank</th><th className="th">Result</th></tr></thead>
          <tbody>
            {shown.map((r: any) => (
              <tr key={r.employeeRef} className="border-t border-slate-100">
                <td className="td">{r.employeeRef}</td><td className="td">{r.name}</td>
                <td className="td text-right tabular-nums">{gbp(r.approvedGross)}</td>
                <td className={`td text-right tabular-nums ${r.statuses.includes("gross_differs") ? "font-semibold text-rose-700" : ""}`}>{gbp(r.sageGross)}</td>
                <td className="td text-right tabular-nums">{gbp(r.sageNet)}</td>
                <td className={`td text-right tabular-nums ${r.statuses.includes("net_differs") ? "font-semibold text-rose-700" : ""}`}>{gbp(r.bankAmount)}</td>
                <td className="td text-xs">{r.statuses.map((s: string) => RECON_LABEL[s] ?? s).join("; ")}{r.statuses.includes("gross_differs") && ` (${gbp(r.grossDiff)})`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {recon.unmatchedBankPayments.length > 0 && (
        <div className="border-t border-slate-100 px-5 py-3 text-sm text-rose-800">Bank payments not matched to any employee: {recon.unmatchedBankPayments.map((p: any) => `${p.name} ${gbp(p.amount)}`).join(", ")}</div>
      )}
    </div>
  );
}

function Documents({ run, docs, staff, reload }: { run: any; docs: any[]; staff: boolean; reload: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [visible, setVisible] = useState(true);
  const label: Record<string, string> = { source: "Your upload", report: "Report", bank_file: "Bank file", payslips: "Payslips" };
  return (
    <div className="space-y-4">
      {staff && (
        <div className="card flex flex-wrap items-end gap-3 p-4">
          <div><label className="label">Add report (payroll summary, payslips, P32…)</label><input type="file" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />Visible to client</label>
          <button className="btn-primary" disabled={!file} onClick={async () => { const fd = new FormData(); fd.append("file", file!); fd.append("kind", "report"); fd.append("visibleToClient", String(visible)); await fetch(`/api/runs/${run.id}/documents`, { method: "POST", body: fd }); setFile(null); reload(); }}>Upload</button>
        </div>
      )}
      {docs.length === 0 ? <Empty>No documents yet.</Empty> : (
        <div className="card divide-y divide-slate-100">
          {docs.map((doc) => (
            <a key={doc.id} href={`/api/documents/${doc.id}`} className="flex items-center justify-between px-5 py-3 text-sm hover:bg-slate-50">
              <span className="font-medium">📎 {doc.name}</span>
              <span className="flex items-center gap-3 text-slate-500"><span className="pill bg-slate-100">{label[doc.kind] ?? doc.kind}</span>{staff && !doc.visibleToClient && <span className="pill bg-slate-800 text-white">Bureau only</span>}{dateTime(doc.createdAt)}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
