"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { STATEMENT_TAX } from "@/lib/engine/starterChecklist";
import { missingEmployeeInfo, type InfoField } from "@/lib/engine/employeeInfo";
import { Modal } from "./ui";

/** Click a person on People: change anything, with what's missing highlighted. */
export function EditEmployee({ clientId, emp, staff, lateNote, onClose, onDone }: { clientId: string; emp: any; staff: boolean; lateNote?: string; onClose: () => void; onDone: () => void }) {
  const d: Record<string, string> = emp.details ?? {};
  const missing = new Set<InfoField>(missingEmployeeInfo(emp).map((m) => m.field));
  const start = {
    forename: emp.forename ?? "", surname: emp.surname ?? "", dateOfBirth: emp.dateOfBirth ?? "", niNumber: "", startDate: emp.startDate ?? "", leaveDate: emp.leaveDate ?? "",
    gender: d.gender ?? "", address: d.address ?? "", postcode: d.postcode ?? "", starterStatement: d.starterStatement ?? "", studentLoan: d.studentLoan ?? "",
    sortCode: "", accountNumber: "",
  };
  const [v, setV] = useState(start);
  const [changeBank, setChangeBank] = useState(missing.has("bank"));
  const [changeNi, setChangeNi] = useState(!emp.niNumber);
  const [phone, setPhone] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value }) });
  const miss = (field: InfoField) => (missing.has(field) ? "ring-2 ring-amber-300 rounded-xl p-2 -m-2 bg-amber-50/60" : "");
  const Tag = ({ field }: { field: InfoField }) => (missing.has(field) ? <span className="ml-1 text-[11px] font-semibold normal-case text-amber-700">missing</span> : null);
  const bankUnconfirmed = emp.sortCode && !emp.bankVerifiedBy && (String(d.addedBy ?? "").includes("(client)") || d.bankNeedsPhoneCheck);

  const save = async () => {
    setBusy(true); setErr("");
    const body: Record<string, unknown> = {};
    for (const k of Object.keys(start) as (keyof typeof start)[]) if (!["niNumber", "sortCode", "accountNumber"].includes(k) && v[k] !== start[k]) body[k] = v[k] || null;
    if (changeNi && v.niNumber.trim()) body.niNumber = v.niNumber;
    if (changeBank && (v.sortCode || v.accountNumber)) { body.sortCode = v.sortCode; body.accountNumber = v.accountNumber; }
    if (staff && phone.trim()) body.bankConfirmedByPhone = phone.trim();
    try { await api(`/clients/${clientId}/employees/${emp.id}`, { method: "PATCH", json: body }); onDone(); onClose(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Modal title={`${emp.forename} ${emp.surname} (${emp.employeeRef})`} onClose={onClose}>
      <form className="max-h-[70vh] space-y-4 overflow-y-auto pr-1" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {lateNote && <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">{lateNote}</p>}
        {missing.size > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Missing details are highlighted. Fill in what you have.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className="label">First names</label><input className="input" required {...f("forename")} /></div>
          <div><label className="label">Last name</label><input className="input" required {...f("surname")} /></div>
          <div className={miss("dateOfBirth")}><label className="label">Date of birth<Tag field="dateOfBirth" /></label><input className="input" type="date" {...f("dateOfBirth")} /></div>
          <div className={miss("niNumber")}><label className="label">NI number<Tag field="niNumber" /></label>
            {changeNi ? <input className="input" placeholder="AB123456C" {...f("niNumber")} /> : <div className="flex items-center gap-2"><span className="font-mono text-sm">{emp.niNumber}</span><button type="button" className="text-xs font-semibold underline" onClick={() => setChangeNi(true)}>Change</button></div>}
          </div>
          <div className={miss("gender")}><label className="label">Gender<Tag field="gender" /></label><select className="input" {...f("gender")}><option value="">Not given</option><option>Female</option><option>Male</option></select></div>
          <div className={miss("startDate")}><label className="label">Start date<Tag field="startDate" /></label><input className="input" type="date" {...f("startDate")} /></div>
        </div>
        <div className={`grid gap-3 sm:grid-cols-[1fr_140px] ${miss("address")}`}>
          <div><label className="label">Home address<Tag field="address" /></label><input className="input" placeholder="House, street, town" {...f("address")} /></div>
          <div><label className="label">Postcode</label><input className="input" {...f("postcode")} /></div>
        </div>
        <div className={miss("starterStatement")}><label className="label">Starter statement<Tag field="starterStatement" /></label>
          <select className="input" {...f("starterStatement")}><option value="">Not given</option>{(["A", "B", "C"] as const).map((s) => <option key={s} value={s}>{s}. {STATEMENT_TAX[s]}</option>)}</select>
        </div>
        <div><label className="label">Student loan</label><input className="input" placeholder="e.g. None, Plan 2" {...f("studentLoan")} /></div>
        <div className={miss("bank")}><label className="label">Bank details<Tag field="bank" /></label>
          {changeBank ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <input className="input" inputMode="numeric" placeholder="Sort code" {...f("sortCode")} />
              <input className="input" inputMode="numeric" placeholder="Account number" {...f("accountNumber")} />
              <p className="text-xs text-slate-500 sm:col-span-2">{staff ? "New bank details are held back until someone confirms them with the employee by phone." : "We'll phone the employee to confirm new bank details before we pay into them."}</p>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm"><span className="font-mono">{emp.sortCode} {emp.accountNumber}</span>{bankUnconfirmed && <span className="pill bg-sky-100 text-sky-800">{staff ? "Not yet confirmed by phone" : "We're confirming these"}</span>}<button type="button" className="text-xs font-semibold underline" onClick={() => setChangeBank(true)}>Change</button></div>
          )}
          {staff && (bankUnconfirmed || (changeBank && v.sortCode)) && <input className="input mt-2" placeholder="Confirmed by phone? Who, and which number (leave blank if not yet)" value={phone} onChange={(e) => setPhone(e.target.value)} />}
        </div>
        <div><label className="label">Leaving date (if they've left)</label><input className="input" type="date" {...f("leaveDate")} /></div>
        {err && <p className="text-sm text-rose-600">{err}</p>}
        <div className="flex justify-end gap-2"><button type="button" className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy}>Save changes</button></div>
      </form>
    </Modal>
  );
}
