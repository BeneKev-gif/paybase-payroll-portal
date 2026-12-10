import { useState } from "react";
import { api } from "../api";
import type { StarterChecklist } from "../../engine/starterChecklist";
import { Modal } from "./ui";
import { ChecklistAnswers, PdfPages } from "./StarterChecklist";
import { Dropzone } from "./journey";
import { readStarterPdf } from "./starterPdf";

const blank = { employeeRef: "", forename: "", surname: "", dateOfBirth: "", niNumber: "", startDate: "", sortCode: "", accountNumber: "" };
type Item = { file: File; c?: StarterChecklist; error?: string; state: "todo" | "added" | "skipped"; v?: typeof blank; checked?: boolean };

/** Staff: add a new starter, usually from a starter checklist the client emailed in. The PDF sits beside the form. */
export function AddStarter({ clientId, staff, onClose, onDone }: { clientId: string; staff: boolean; onClose: () => void; onDone: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [at, setAt] = useState(-1);
  const [reading, setReading] = useState(0);
  const [manual, setManual] = useState(false);
  const [v, setV] = useState(blank);
  const cur = at >= 0 ? items[at] : null;
  const pdf = cur?.c ? { file: cur.file, c: cur.c } : null;
  const [checked, setChecked] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value }) });
  const open = (list: Item[], i: number) => {
    const it = list[i], c = it?.c;
    setAt(i); setChecked(!!it?.checked); setErr("");
    setV(it?.v ?? (c ? { ...blank, forename: c.forenames, surname: c.surname, dateOfBirth: c.dateOfBirth ?? "", niNumber: c.niNumber, startDate: c.startDate ?? "" } : blank));
  };
  /** Slide to another checklist, keeping what was typed on this one. */
  const go = (i: number) => {
    const list = items.map((x, k) => (k === at && x.state === "todo" ? { ...x, v, checked } : x));
    setItems(list); open(list, i);
  };
  const readable = items.map((x, i) => [x, i] as const).filter(([x]) => x.c).map(([, i]) => i);
  const pos = readable.indexOf(at);
  /** Several PDFs at once: each is read here in the browser, then checked and added one at a time. */
  const take = async (files: File[]) => {
    const pdfs = files.filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf").slice(0, 50);
    setReading(pdfs.length);
    const list: Item[] = [];
    for (const file of pdfs) {
      try { const r = await readStarterPdf(file); list.push(r.ok ? { file, c: r.checklist, state: "todo" } : { file, error: r.reason, state: "skipped" }); }
      catch { list.push({ file, error: "Couldn't read this PDF.", state: "skipped" }); }
    }
    setReading(0); setItems(list);
    const first = list.findIndex((x) => x.c);
    if (first >= 0) open(list, first); else setAt(-2);
  };
  const next = (list: Item[]) => {
    const n = list.findIndex((x, i) => i > at && x.state === "todo" && x.c);
    const any = n >= 0 ? n : list.findIndex((x) => x.state === "todo" && x.c);
    if (any >= 0) open(list, any); else { setAt(-2); }
  };
  const mark = (state: Item["state"]) => { const list = items.map((x, i) => (i === at ? { ...x, state } : x)); setItems(list); next(list); };
  const save = async () => {
    setBusy(true); setErr("");
    const c = pdf?.c;
    const body = { ...v, startDate: v.startDate || null, checklist: c ? { gender: c.gender, address: c.address, postcode: c.postcode, country: c.country, statement: c.statement, studentLoanExempt: c.studentLoanExempt, loanPlans: c.loanPlans, declarationDate: c.declarationDate, fromPdf: true } : undefined };
    const fd = new FormData();
    fd.set("data", JSON.stringify(body));
    if (pdf) fd.set("file", pdf.file);
    try { await api(`/clients/${clientId}/employees/starter`, { method: "POST", body: fd }); onDone(); if (pdf) mark("added"); else onClose(); }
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
      <div className="flex justify-end gap-2">
        {pdf && items.length > 1 ? <button type="button" className="btn-ghost" onClick={() => mark("skipped")}>Skip this one</button> : <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>}
        <button className="btn-primary" disabled={busy || (!!pdf && !checked)}>{pdf && items.filter((x) => x.state === "todo" && x.c).length > 1 ? "Add and go to next" : "Add starter"}</button>
      </div>
    </form>
  );
  const progress = items.length > 1 && (
    <div className="mb-4 flex flex-wrap gap-1.5">
      {items.map((x, i) => (
        <button type="button" key={i} disabled={!x.c} onClick={() => go(i)} title={x.error ?? x.file.name} className={`pill ${i === at ? "bg-brand-600 text-white" : x.state === "added" ? "bg-emerald-100 text-emerald-800" : x.error ? "bg-rose-100 text-rose-800" : x.state === "skipped" ? "bg-slate-200 text-slate-600" : "bg-slate-100 text-slate-700"}`}>
          {x.state === "added" ? "✓ " : ""}{x.c ? `${x.c.forenames.split(" ")[0]} ${x.c.surname}`.trim() || x.file.name : x.file.name}
        </button>
      ))}
    </div>
  );
  const done = at === -2 && items.length > 0;
  return (
    <Modal wide={!!pdf} title={items.length > 1 ? `Add new starters (${items.filter((x) => x.state === "added").length} of ${items.filter((x) => x.c).length} added)` : "Add a new starter"} onClose={onClose}>
      {progress}
      {pdf ? (
        <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
          <div className="max-h-[75vh] overflow-y-auto rounded-xl bg-slate-100 p-3"><PdfPages key={at} file={pdf.file} /></div>
          <div>
            {readable.length > 1 && (
              <div className="mb-4 flex items-center justify-between text-sm">
                <button type="button" className="btn-ghost !py-1" disabled={pos <= 0} onClick={() => go(readable[pos - 1])}>← Previous</button>
                <span className="font-semibold">Checklist {pos + 1} of {readable.length}{items[at]?.state === "added" ? " (added)" : ""}</span>
                <button type="button" className="btn-ghost !py-1" disabled={pos >= readable.length - 1} onClick={() => go(readable[pos + 1])}>Next →</button>
              </div>
            )}
            {items[at]?.state === "added" ? <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Added. Use Next to carry on.</p> : fields}
          </div>
        </div>
      ) : done ? (
        <div className="space-y-3 text-sm">
          <p className="font-semibold">{items.filter((x) => x.state === "added").length} added.</p>
          {items.filter((x) => x.error).length > 0 && <div className="rounded-lg bg-amber-50 p-3 text-amber-900"><p className="font-semibold">These couldn't be read, so add them by typing the details:</p><ul className="mt-1 list-disc pl-5">{items.filter((x) => x.error).map((x) => <li key={x.file.name}>{x.file.name}: {x.error}</li>)}</ul></div>}
          {items.some((x) => x.state === "skipped" && !x.error) && <p className="text-slate-600">Skipped: {items.filter((x) => x.state === "skipped" && !x.error).map((x) => x.file.name).join(", ")}</p>}
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => { setItems([]); setAt(-1); setManual(true); }}>Type one in</button><button className="btn-primary" onClick={onClose}>Done</button></div>
        </div>
      ) : manual ? fields : reading ? (
        <div className="rounded-2xl border-2 border-dashed border-brand-300 bg-brand-50/40 px-6 py-8 text-center text-sm text-slate-600">Reading {reading} checklist{reading > 1 ? "s" : ""}…</div>
      ) : (
        <div className="space-y-3">
          <Dropzone accept="application/pdf,.pdf" multiple onFiles={take} title="Drop their HMRC starter checklists" hint="One or several PDFs at once. We fill the details in, then you check each person before they're added." />
          <button className="text-sm font-semibold underline" onClick={() => setManual(true)}>No checklist? Type the details in</button>
        </div>
      )}
    </Modal>
  );
}
