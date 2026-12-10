import { useState } from "react";
import { api } from "../api";
import { STATEMENT_TAX } from "../../engine/starterChecklist";
import type { MissingInfo } from "../../engine/employeeInfo";
import { Modal } from "./ui";

/** Fill the gaps in one person's record. Only blank fields are asked for; nothing already held can be changed here. */
export function FillDetails({ clientId, emp, missing, onClose, onDone }: { clientId: string; emp: any; missing: MissingInfo[]; onClose: () => void; onDone: () => void }) {
  const has = (f: MissingInfo["field"]) => missing.some((m) => m.field === f);
  const [v, setV] = useState<Record<string, string>>({ address: emp.details?.address ?? "", postcode: emp.details?.postcode ?? "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const f = (k: string) => ({ value: v[k] ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value }) });
  const save = async () => {
    setBusy(true); setErr("");
    const body = Object.fromEntries(Object.entries(v).filter(([k, x]) => x.trim() && !(k === "address" && emp.details?.address) && !(k === "postcode" && emp.details?.postcode)));
    try { await api(`/clients/${clientId}/employees/${emp.id}/fill`, { json: body }); onDone(); onClose(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Missing details: ${emp.forename} ${emp.surname}`} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <p className="text-sm text-slate-600">Fill in what you have. Anything you leave blank stays on the list.</p>
        {has("dateOfBirth") && <div><label className="label">Date of birth</label><input className="input" type="date" {...f("dateOfBirth")} /></div>}
        {has("gender") && <div><label className="label">Gender (as HMRC records it)</label><select className="input" {...f("gender")}><option value="">Choose</option><option>Female</option><option>Male</option></select></div>}
        {has("address") && (
          <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
            <div><label className="label">Home address</label><input className="input" disabled={!!emp.details?.address} placeholder="House, street, town" {...f("address")} /></div>
            <div><label className="label">Postcode</label><input className="input" disabled={!!emp.details?.postcode} {...f("postcode")} /></div>
          </div>
        )}
        {has("startDate") && <div><label className="label">Start date</label><input className="input" type="date" {...f("startDate")} /></div>}
        {has("starterStatement") && (
          <div><span className="label">Starter statement (from their starter checklist)</span>
            <div className="space-y-2">{(["A", "B", "C"] as const).map((s) => (
              <label key={s} className="flex items-start gap-2 rounded-lg border border-slate-200 p-2 text-sm"><input type="radio" name="st" className="mt-1" checked={v.starterStatement === s} onChange={() => setV({ ...v, starterStatement: s })} /><span><b>{s}.</b> {STATEMENT_TAX[s]}</span></label>
            ))}</div>
          </div>
        )}
        {has("bank") && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="label">Sort code</label><input className="input" inputMode="numeric" placeholder="00-00-00" {...f("sortCode")} /></div>
            <div><label className="label">Account number</label><input className="input" inputMode="numeric" placeholder="8 digits" {...f("accountNumber")} /></div>
            <p className="text-xs text-slate-500 sm:col-span-2">We phone the employee to confirm bank details before we pay them.</p>
          </div>
        )}
        {has("niNumber") && <div><label className="label">NI number (if they have one)</label><input className="input" placeholder="AB123456C" {...f("niNumber")} /></div>}
        {err && <p className="text-sm text-rose-600">{err}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Save</button></div>
      </form>
    </Modal>
  );
}
