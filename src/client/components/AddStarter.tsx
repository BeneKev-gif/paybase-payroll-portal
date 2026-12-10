import { useState } from "react";
import { api } from "../api";
import type { StarterChecklist } from "../../engine/starterChecklist";
import { Modal } from "./ui";
import { ChecklistAnswers, ChecklistDrop, PdfPages } from "./StarterChecklist";

/** Staff: add a new starter, usually from a starter checklist the client emailed in. The PDF sits beside the form. */
export function AddStarter({ clientId, staff, onClose, onDone }: { clientId: string; staff: boolean; onClose: () => void; onDone: () => void }) {
  const [pdf, setPdf] = useState<{ file: File; c: StarterChecklist } | null>(null);
  const [manual, setManual] = useState(false);
  const [v, setV] = useState({ employeeRef: "", forename: "", surname: "", dateOfBirth: "", niNumber: "", startDate: "", sortCode: "", accountNumber: "" });
  const [checked, setChecked] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value }) });
  const read = (file: File, c: StarterChecklist) => {
    setPdf({ file, c }); setChecked(false);
    setV({ ...v, forename: c.forenames, surname: c.surname, dateOfBirth: c.dateOfBirth ?? "", niNumber: c.niNumber, startDate: c.startDate ?? "" });
  };
  const save = async () => {
    setBusy(true); setErr("");
    const c = pdf?.c;
    const body = { ...v, startDate: v.startDate || null, checklist: c ? { gender: c.gender, address: c.address, postcode: c.postcode, country: c.country, statement: c.statement, studentLoanExempt: c.studentLoanExempt, loanPlans: c.loanPlans, declarationDate: c.declarationDate, fromPdf: true } : undefined };
    const fd = new FormData();
    fd.set("data", JSON.stringify(body));
    if (pdf) fd.set("file", pdf.file);
    try { await api(`/clients/${clientId}/employees/starter`, { method: "POST", body: fd }); onDone(); onClose(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const fields = (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label">{staff ? "Employee ref (Sage)" : "Employee number"}</label><input className="input" required {...f("employeeRef")} /></div>
        <div className="hidden sm:block" />
        <div><label className="label">First names</label><input className="input" required {...f("forename")} /></div>
        <div><label className="label">Last name</label><input className="input" required {...f("surname")} /></div>
        <div><label className="label">Date of birth</label><input className="input" type="date" required {...f("dateOfBirth")} /></div>
        <div><label className="label">NI number</label><input className="input" placeholder="AB123456C" {...f("niNumber")} /></div>
        <div><label className="label">Start date</label><input className="input" type="date" {...f("startDate")} /></div>
        <div className="hidden sm:block" />
        <div><label className="label">Sort code (optional)</label><input className="input" inputMode="numeric" {...f("sortCode")} /></div>
        <div><label className="label">Account number (optional)</label><input className="input" inputMode="numeric" {...f("accountNumber")} /></div>
      </div>
      {(v.sortCode || v.accountNumber || !staff) && <p className="text-xs text-amber-800">{staff ? "Bank details entered here are held back from payment until someone phones the employee to confirm them." : "We phone the employee to confirm bank details before we pay them."}</p>}
      {pdf && <ChecklistAnswers c={pdf.c} />}
      {pdf && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={checked} onChange={(e) => setChecked(e.target.checked)} /><span>I've checked every detail against the checklist on the left.</span></label>}
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || (!!pdf && !checked)}>Add starter</button></div>
    </form>
  );
  return (
    <Modal wide={!!pdf} title="Add a new starter" onClose={onClose}>
      {pdf ? (
        <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
          <div className="max-h-[75vh] overflow-y-auto rounded-xl bg-slate-100 p-3"><PdfPages file={pdf.file} /></div>
          <div>{fields}</div>
        </div>
      ) : manual ? fields : (
        <div className="space-y-3">
          <ChecklistDrop onRead={read} compact />
          <button className="text-sm font-semibold underline" onClick={() => setManual(true)}>No checklist? Type the details in</button>
        </div>
      )}
    </Modal>
  );
}
