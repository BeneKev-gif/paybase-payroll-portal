"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { STATEMENT_TAX, type StarterChecklist } from "@/lib/engine/starterChecklist";
import { Modal } from "./ui";
import { PdfPages } from "./StarterChecklist";
import { readStarterPdf } from "./starterPdf";

const dmy = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join("/") : "–");
const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

interface Row { key: string; label: string; value: string; formSays?: string }

/**
 * Bureau sign-off for a new starter or client-supplied bank details. Staff tick each detail against the employee's
 * starter checklist (shown alongside) and confirm the bank details by phone. Ticks are kept in the audit trail.
 */
export function StarterSignOff({ issue, queue, onClose, onDone }: { issue: any; queue?: any[]; onClose: () => void; onDone: () => Promise<void> }) {
  // Several starters to check: slide between them, signing each off on its own.
  const [list] = useState(() => (queue?.some((i) => i.id === issue.id) ? queue : [issue])); // fixed when opened, so signing off doesn't reshuffle it
  const [idx, setIdx] = useState(Math.max(0, list.findIndex((i) => i.id === issue.id)));
  const [signed, setSigned] = useState<string[]>([]);
  const current = list[idx];
  const nav = list.length > 1 && (
    <div className="mb-4 flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm">
      <button className="btn-ghost !py-1" disabled={idx === 0} onClick={() => setIdx(idx - 1)}>← Previous</button>
      <span className="font-semibold">Starter {idx + 1} of {list.length}{signed.includes(current.id) ? " (signed off)" : ""}</span>
      <button className="btn-ghost !py-1" disabled={idx === list.length - 1} onClick={() => setIdx(idx + 1)}>Next →</button>
    </div>
  );
  const afterSign = async () => {
    const done = [...signed, current.id];
    setSigned(done);
    await onDone();
    const next = list.findIndex((i, k) => k > idx && !done.includes(i.id));
    const any = next >= 0 ? next : list.findIndex((i) => !done.includes(i.id));
    if (any >= 0) setIdx(any); else onClose();
  };
  return <OneStarter key={current.id} issue={current} nav={nav} signedOff={signed.includes(current.id)} onClose={onClose} onSigned={afterSign} />;
}

function OneStarter({ issue, nav, signedOff, onClose, onSigned }: { issue: any; nav: React.ReactNode; signedOff: boolean; onClose: () => void; onSigned: () => Promise<void> }) {
  const [data, setData] = useState<{ employee: any; documentId: string | null } | null>(null);
  const [form, setForm] = useState<StarterChecklist | null>(null);
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { api(`/issues/${issue.id}/starter-review`).then(setData).catch((e) => setErr(e.message)); }, [issue.id]);
  const pdfUrl = data?.documentId ? `/api/documents/${data.documentId}?inline=1` : null;
  // Read the stored PDF again, so anything the client changed from what the form says stands out.
  useEffect(() => {
    if (!pdfUrl) return;
    (async () => {
      const blob = await (await fetch(pdfUrl, { credentials: "same-origin" })).blob();
      const r = await readStarterPdf(new File([blob], "checklist.pdf", { type: "application/pdf" }));
      if (r.ok) setForm(r.checklist);
    })().catch(() => {});
  }, [pdfUrl]);

  const e = data?.employee;
  const d: Record<string, string> = e?.details ?? {};
  const rows = useMemo<Row[]>(() => {
    if (!e) return [];
    const diff = (saved: string, fromForm: string | null | undefined, show = fromForm) => (form && fromForm != null && norm(saved) !== norm(fromForm) ? show ?? "blank" : undefined);
    const name = `${e.forename} ${e.surname}`;
    const out: Row[] = [
      { key: "name", label: "Name", value: name, formSays: diff(name, form ? `${form.forenames} ${form.surname}` : null) },
      { key: "dob", label: "Date of birth", value: dmy(e.dateOfBirth), formSays: diff(e.dateOfBirth ?? "", form?.dateOfBirth, dmy(form?.dateOfBirth)) },
      { key: "ni", label: "NI number", value: e.niNumber ?? "None given", formSays: diff(e.niNumber ?? "", form?.niNumber) },
      { key: "start", label: "Start date", value: dmy(e.startDate), formSays: form?.startDate ? diff(e.startDate ?? "", form.startDate, dmy(form.startDate)) : undefined },
    ];
    if (data?.documentId) {
      const st = d.starterStatement as keyof typeof STATEMENT_TAX | undefined;
      out.push(
        { key: "statement", label: "Statement", value: st ? `${st}. ${STATEMENT_TAX[st]}` : "None ticked" },
        { key: "loan", label: "Student loan", value: d.studentLoan ?? "Not answered" },
        { key: "personal", label: "Gender and address", value: [d.gender, d.address, d.postcode, d.country].filter(Boolean).join(", ") || "–" },
        { key: "declaration", label: "Declaration", value: d.starterDeclarationDate ? `Signed ${dmy(d.starterDeclarationDate)}` : "Ticked" },
      );
    }
    if (e.sortCode) out.push({ key: "bank", label: "Bank details", value: `${e.sortCode.replace(/(\d{2})(\d{2})(\d{2})/, "$1-$2-$3")}  ${e.accountNumber}` });
    return out;
  }, [e, form, data?.documentId]);

  const allTicked = rows.length > 0 && rows.every((r) => ticks[r.key]);
  const sign = async () => {
    setBusy(true); setErr("");
    const parts = [data?.documentId ? "Details checked against their starter checklist" : "Details checked", e?.sortCode ? "bank details confirmed by phone with the employee" : null, note.trim() || null].filter(Boolean);
    try {
      await api(`/issues/${issue.id}/resolve`, { json: { action: "signoff", reason: parts.join("; "), checked: rows.map((r) => r.label) } });
      await onSigned();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };

  const checklistPanel = (
    <div className="space-y-3">
      {rows.map((r) => (
        <label key={r.key} className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${r.formSays ? "border-amber-300 bg-amber-50" : "border-slate-200"}`}>
          <input type="checkbox" className="mt-1" checked={!!ticks[r.key]} onChange={(x) => setTicks({ ...ticks, [r.key]: x.target.checked })} />
          <span className="min-w-0">
            <span className="block text-xs text-slate-500">{r.label}</span>
            <span className="block font-medium text-ink">{r.value}</span>
            {r.formSays && <span className="mt-1 block text-xs font-semibold text-amber-800">The client changed this. The form says: {r.formSays}</span>}
            {r.key === "bank" && <span className="mt-1 block text-xs text-slate-600">Phone the employee on a number from the client's own records (not one from this form or an email) and have them read these back to you.</span>}
          </span>
        </label>
      ))}
      {form && form.warnings.length > 0 && <ul className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{form.warnings.map((w) => <li key={w}>⚠ {w}</li>)}</ul>}
      <textarea className="input h-20" placeholder="Note for the audit trail (optional)" value={note} onChange={(x) => setNote(x.target.value)} />
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <div className="flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={busy || !allTicked} onClick={sign}>{allTicked ? "Sign off" : `Tick all ${rows.length} to sign off`}</button>
      </div>
    </div>
  );

  return (
    <Modal wide={!!data?.documentId || !!nav} title={`Check new starter: ${issue.employeeRef}`} onClose={onClose}>
      {nav}
      {signedOff ? <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Signed off. Use Next to carry on.</p> : !data ? <p className="text-sm text-slate-500">{err || "Loading…"}</p> : !e ? (
        <p className="text-sm text-slate-600">The client hasn't sent this person's details yet.</p>
      ) : data.documentId ? (
        <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
          <div className="max-h-[75vh] overflow-y-auto rounded-xl bg-slate-100 p-3"><PdfPages src={pdfUrl!} /></div>
          <div><p className="mb-3 text-sm text-slate-600">Tick each detail once you've checked it against their starter checklist. Your ticks are kept in the audit trail.</p>{checklistPanel}</div>
        </div>
      ) : (
        <div><p className="mb-3 text-sm text-slate-600">No starter checklist was sent with these details. Tick each one once you've checked it.</p>{checklistPanel}</div>
      )}
    </Modal>
  );
}
