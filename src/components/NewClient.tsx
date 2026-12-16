"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { Modal } from "@/components/ui";
import { LANES, type Lane } from "@/lib/engine";

/** First screen of setting up a client: who they are and which of the three lanes they go in. The rest is on their Setup page. */
export function NewClient({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [f, setF] = useState({ name: "", payFrequency: "monthly", lane: "template" as Lane, contactName: "", contactEmail: "" });
  const [matches, setMatches] = useState<"" | "yes" | "no">("");
  const [from, setFrom] = useState("");
  const [layouts, setLayouts] = useState<{ id: string; name: string; payFrequency: string }[]>([]);
  // Another payroll for an employer we already have (weekly and monthly, two monthly payrolls...).
  const [employerOf, setEmployerOf] = useState("");
  const [another, setAnother] = useState(false);
  const [payrollName, setPayrollName] = useState("");
  const [employers, setEmployers] = useState<{ id: string; name: string; payrolls: string[] }[]>([]);
  useEffect(() => {
    api("/clients/layouts").then(setLayouts).catch(() => setLayouts([]));
    api("/clients").then((cs: any[]) => {
      const m = new Map<string, { id: string; name: string; payrolls: string[] }>();
      for (const c of cs) { const k = c.employer?.id ?? c.id; const e = m.get(k) ?? { id: c.id, name: c.employer?.name ?? c.name, payrolls: [] as string[] }; e.payrolls.push(`${c.payrollName ?? "main payroll"} (${c.payFrequency})`); m.set(k, e); }
      setEmployers([...m.values()]);
    }).catch(() => {});
    const q = new URLSearchParams(window.location.search).get("employerOf");
    if (q) { setAnother(true); setEmployerOf(q); }
  }, []);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true); setErr("");
    try { const r = await api<{ id: string }>("/clients", { json: { ...f, name: another ? "-" : f.name, employerOf: another ? employerOf : undefined, payrollName: payrollName.trim() || undefined, layoutFrom: f.lane === "mapped" && matches === "yes" && from ? from : undefined } }); router.push(`/clients/${r.id}/setup`); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Modal title="Set up a new client" onClose={onClose} wide>
      {employers.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-1.5"><input type="radio" checked={!another} onChange={() => setAnother(false)} />A new employer</label>
          <label className="flex items-center gap-1.5"><input type="radio" checked={another} onChange={() => setAnother(true)} />Another payroll for an employer we already have</label>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {another ? (
          <div><label className="label">Employer</label>
            <select className="input" value={employerOf} onChange={(e) => setEmployerOf(e.target.value)}>
              <option value="">Choose…</option>
              {employers.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
            {employerOf && <p className="mt-1 text-xs text-slate-500">Already has: {employers.find((e) => e.id === employerOf)?.payrolls.join(", ")}</p>}</div>
        ) : <div><label className="label">Client name</label><input className="input" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>}
        <div><label className="label">Pay frequency</label>
          <select className="input" value={f.payFrequency} onChange={(e) => setF({ ...f, payFrequency: e.target.value })}>{["weekly", "fortnightly", "four-weekly", "monthly"].map((x) => <option key={x}>{x}</option>)}</select></div>
        <div><label className="label">{another ? "This payroll's name" : "Payroll name (only if they'll have more than one)"}</label><input className="input" placeholder="e.g. Weekly staff, Monthly salaried" value={payrollName} onChange={(e) => setPayrollName(e.target.value)} /></div>
        <div className="hidden md:block" />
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
      {f.lane === "mapped" && (
        <div className="mt-4 rounded-xl border border-slate-200 p-4 text-sm">
          <div className="font-semibold">Does their file match a client we already have?{another ? " (often the employer's other payroll)" : ""}</div>
          <p className="mt-0.5 text-slate-500">For example the same rota or till system. Their layout is copied as a starting point, not linked: changing one later never affects the other.</p>
          <div className="mt-2 flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1.5"><input type="radio" checked={matches === "no"} onChange={() => setMatches("no")} />No, or not sure</label>
            <label className="flex items-center gap-1.5"><input type="radio" checked={matches === "yes"} onChange={() => setMatches("yes")} />Yes</label>
            {matches === "yes" && (
              <select className="input max-w-xs" value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">Choose the client…</option>
                {layouts.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.payFrequency})</option>)}
              </select>
            )}
          </div>
          {matches === "yes" && from && <p className="mt-2 text-xs text-slate-500">Copied: which column is which, site or pay type rows, and columns not used. Not copied: Sage code numbers (they belong to each client's own Sage company) and their people. The proof run then checks the copy against this client's own past payroll.</p>}
          {matches === "no" && <p className="mt-2 text-xs text-slate-500">Not sure? When you load their file on the next screen, the portal tells you if it looks like a client we already have.</p>}
        </div>
      )}
      {f.lane !== "template" && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Worth one more try first: our template needs no setup and nothing can break when they change their spreadsheet. {f.lane === "custom" ? "Custom work also needs a setup fee agreed before anyone builds it. If they use the same system as a client we already have, choose their own layout and copy that client instead." : ""}</p>}
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-5 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || (another ? !employerOf || !payrollName.trim() : !f.name.trim()) || (f.lane === "mapped" && matches === "yes" && !from)} onClick={create}>Start setup</button></div>
    </Modal>
  );
}
