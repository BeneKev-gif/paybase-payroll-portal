"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { Modal } from "@/components/ui";
import { LANES, type Lane } from "@/lib/engine";

/** First screen of setting up a client: who they are and which of the three lanes they go in. The rest is on their Setup page. */
export function NewClient({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [f, setF] = useState({ name: "", payFrequency: "monthly", lane: "template" as Lane, contactName: "", contactEmail: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true); setErr("");
    try { const r = await api<{ id: string }>("/clients", { json: f }); router.push(`/clients/${r.id}/setup`); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Modal title="Set up a new client" onClose={onClose} wide>
      <div className="grid gap-3 md:grid-cols-2">
        <div><label className="label">Client name</label><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div><label className="label">Pay frequency</label>
          <select className="input" value={f.payFrequency} onChange={(e) => setF({ ...f, payFrequency: e.target.value })}>{["weekly", "fortnightly", "four-weekly", "monthly"].map((x) => <option key={x}>{x}</option>)}</select></div>
        <div><label className="label">Contact name (optional)</label><input className="input" value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></div>
        <div><label className="label">Contact email (optional)</label><input className="input" type="email" value={f.contactEmail} onChange={(e) => setF({ ...f, contactEmail: e.target.value })} /></div>
      </div>
      <div className="mt-5 font-semibold">How will they send their payroll?</div>
      <div className="mt-2 grid gap-3 md:grid-cols-3">
        {LANES.map((l) => (
          <button key={l.key} onClick={() => setF({ ...f, lane: l.key })} className={`rounded-xl border-2 p-4 text-left text-sm transition ${f.lane === l.key ? "border-brand-500 bg-brand-50" : "border-slate-200 hover:border-brand-300"}`}>
            <div className="flex items-center justify-between font-semibold">{l.name}{l.key === "template" && <span className="pill bg-emerald-100 text-emerald-800">Recommended</span>}</div>
            <div className="mt-1 text-slate-600">{l.setup}</div>
            <div className="mt-2 text-xs text-slate-500">{l.who}</div>
          </button>
        ))}
      </div>
      {f.lane !== "template" && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Worth one more try first: our template needs no setup and nothing can break when they change their spreadsheet. {f.lane === "custom" ? "Custom work also needs a setup fee agreed before anyone builds it." : ""}</p>}
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-5 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !f.name.trim()} onClick={create}>Start setup</button></div>
    </Modal>
  );
}
