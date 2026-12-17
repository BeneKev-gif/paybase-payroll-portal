"use client";

import { useEffect, useMemo, useState } from "react";
import { downloadTemplate } from "@/components/template";
import Link from "next/link";
import { api, date, dateTime, gbp } from "@/lib/api";
import { useSession } from "@/lib/session";
import { readWorkbook, type ParsedWorkbook } from "@/components/sheet";
import { ChecklistAnswers, ChecklistDrop } from "@/components/StarterChecklist";
import type { StarterChecklist } from "@/lib/engine/starterChecklist";
import { Documents } from "@/components/runParts";
import { AddStarter } from "@/components/AddStarter";
import { Messages } from "@/components/Messages";
import { Deadline, Dropzone, Tick, Tracker, clientStep, dayLong, dayShort, dm, dueShort, hmrcDue, periodName, periodWord } from "@/components/journey";
import { applyMapping, guessHeaderRow, suggestColumns } from "@/lib/engine/mapping";
import { INPUT_FIELDS } from "@/lib/engine/types";
import { canonicalRef } from "@/lib/engine/money";
import { readAdjustmentWorkbook } from "@/lib/engine/adjustments";
import { totals as runTotals } from "@/lib/engine/checks";
import { bureau } from "@/lib/brand";
import { answersFor, waitingOnClient, type ClientAnswer } from "@/lib/engine/answers";

/** The client sees one screen per stage: send hours, sort flagged items, wait, approve, done. */
export function ClientRun({ d, reload }: { d: any; reload: () => Promise<void> }) {
  const { run, client } = d;
  const freq = client.config?.payFrequency;
  const step = clientStep(run);
  const [resend, setResend] = useState(false);
  const header = (
    <div className="space-y-4">
      <Link href="/" className="text-sm font-semibold text-brand-600">Back to home</Link>
      <div className="eyebrow">{step < 4 ? `Step ${Math.min(step + 1, 4)} of 4 · ` : ""}{periodWord(freq)} {dm(run.periodStart)} to {dm(run.periodEnd)}</div>
    </div>
  );
  let body;
  if (run.status === "awaiting_data" || resend) body = <SendHours d={d} onDone={async () => { setResend(false); await reload(); }} onCancel={resend ? () => setResend(false) : undefined} />;
  else if (run.status === "client_fixing") body = <SortItems d={d} reload={reload} onResend={() => { setResend(true); window.scrollTo({ top: 0 }); }} />;
  else if (run.status === "awaiting_client_approval" || run.status === "completed") body = <Approve d={d} reload={reload} />;
  else body = <Running d={d} onResend={run.status === "bureau_review" ? () => setResend(true) : undefined} />;
  return <div className="mx-auto max-w-[1000px] space-y-5">{header}{body}</div>;
}

// ---------------------------------------------------------------- Send hours

function SendHours({ d, onDone, onCancel }: { d: any; onDone: () => Promise<void>; onCancel?: () => void }) {
  const { run, client } = d;
  const [file, setFile] = useState<File | null>(null);
  const [wb, setWb] = useState<ParsedWorkbook | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [staffList, setStaffList] = useState<any[]>([]);
  const [stated, setStated] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // The client can match their own columns; saved to their settings so next time it just reads.
  const [cols, setCols] = useState<Record<string, string>>(client.config.mapping.columns);
  const [matching, setMatching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notNew, setNotNew] = useState(false);
  // Optional second workbook: salaries, additions, deductions, leavers and changes of details.
  const [adjFile, setAdjFile] = useState<File | null>(null);
  const [adjWb, setAdjWb] = useState<ParsedWorkbook | null>(null);
  const adj = useMemo(() => (adjWb ? readAdjustmentWorkbook(adjWb.sheets as any) : null), [adjWb]);
  const pickAdj = async (f: File) => {
    setErr("");
    try {
      const w = await readWorkbook(f);
      const r = readAdjustmentWorkbook(w.sheets as any);
      if (!r.read.length) { setErr(`We couldn't find tabs for salaries, additions, deductions, leavers or changes in ${f.name}.`); return; }
      setAdjFile(f); setAdjWb(w);
    } catch { setErr("We couldn't open that file. Send an Excel (.xlsx) file."); }
  };
  const loadStaff = () => api(`/clients/${client.id}/employees`).then(setStaffList).catch(() => setStaffList([]));
  const mapping = { ...client.config.mapping, columns: cols };
  useEffect(() => { loadStaff(); }, [client.id]);

  const pick = async (f: File) => {
    setErr(""); setFile(f); setWb(null); setNotNew(false);
    try {
      const w = await readWorkbook(f);
      // Spreadsheets often carry scratch tabs: choose the sheet where the most pay lines can be read.
      const best = w.sheets.map((s, i) => ({ i, n: applyMapping(s.data as any, mapping).lines.length })).sort((a, b) => b.n - a.n)[0];
      setWb(w); setSheetIdx(best?.i ?? 0);
      if (!best?.n) { const d = w.sheets[best?.i ?? 0].data as any; const hs = (d[guessHeaderRow(d)] ?? []).map((x: unknown) => String(x ?? "").trim()); setCols({ ...suggestColumns(hs) } as Record<string, string>); setMatching(true); }
      else {
        // A holiday pay amount column the saved layout doesn't know yet (added after it was saved): pick it up.
        const d = w.sheets[best.i].data as any; const hs = (d[guessHeaderRow(d)] ?? []).map((x: unknown) => String(x ?? "").trim());
        const hp = suggestColumns(hs).holidayPay;
        if (hp && !cols.holidayPay && !Object.values(cols).includes(hp)) { setCols({ ...cols, holidayPay: hp }); setMatching(true); }
      }
    } catch { setErr("We couldn't open that file. Send an Excel (.xlsx) or CSV file."); setFile(null); }
  };
  const read = useMemo(() => {
    if (!wb) return null;
    const lines = applyMapping(wb.sheets[sheetIdx].data as any, mapping).lines;
    const t = runTotals(lines);
    const refs = new Set(lines.map((l) => l.employeeRef));
    const known = new Map(staffList.map((e) => [canonicalRef(e.employeeRef), e]));
    const newPeople = [...refs].filter((r) => !known.has(r)).map((r) => { const l = lines.find((x) => x.employeeRef === r)!; return { ref: r, name: `${l.forename} ${l.surname}`.trim() || r }; });
    const missing = staffList.filter((e) => !e.leaveDate && !refs.has(canonicalRef(e.employeeRef)) && !(adj?.lines.some((x) => x.employeeRef === canonicalRef(e.employeeRef)))).map((e) => `${e.forename} ${e.surname}`);
    const hours = lines.reduce((a, l) => a + l.basicHours + l.overtimeHours, 0);
    return { lines, t, people: refs.size, hours, newPeople, missing };
  }, [wb, sheetIdx, staffList, cols, adj]);
  const headers = useMemo(() => { if (!wb) return []; const d = wb.sheets[sheetIdx].data as any; return (d[guessHeaderRow(d)] ?? []).map((x: unknown) => String(x ?? "").trim()).filter(Boolean) as string[]; }, [wb, sheetIdx]);
  const saveCols = async () => {
    setBusy(true); setErr("");
    try { await api(`/clients/${client.id}/hours-columns`, { json: { columns: Object.fromEntries(Object.entries(cols).filter(([, v]) => v)) } }); setMatching(false); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const submit = async () => {
    if (!file || !wb) return;
    if (matching) await saveCols();
    setBusy(true); setErr("");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("sheet", JSON.stringify(wb.sheets[sheetIdx].data));
    if (stated) fd.append("statedGross", stated);
    if (adjFile && adjWb) { fd.append("adjustmentsFile", adjFile); fd.append("adjustments", JSON.stringify(adjWb.sheets)); }
    const res = await fetch(`/api/runs/${run.id}/upload`, { method: "POST", body: fd });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) { setBusy(false); setErr(data.error ?? "Upload failed"); return; }
    await onDone(); setBusy(false);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[26px] font-bold tracking-tight">{run.version > 0 ? "Send a new version" : `Send this ${periodName(client.config?.payFrequency)}'s hours`}</h1>
          {run.dataDueAt && run.version === 0 && <Deadline>Due {dueShort(run.dataDueAt)}</Deadline>}
        </div>
        {!wb ? (
          <>
            <Dropzone accept=".xlsx,.csv" onFiles={(fs) => pick(fs[0])} title="Drop your spreadsheet here, or click to choose it" hint="Excel or CSV, exactly as your system or your manager produces it" />
            {client.config?.onboarding?.lane === "template" && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
                <span className="flex-1 text-slate-600">Need this {periodName(client.config?.payFrequency)}'s spreadsheet? Your people are already in it: just add the hours.</span>
                <button className="btn-ghost" onClick={() => downloadTemplate(client.name, staffList)}>Download your spreadsheet</button>
              </div>
            )}
            <p className="text-sm text-slate-500">Late change after you've sent it? Just send the whole sheet again. We keep every version, so nothing is lost.</p>
          </>
        ) : read && (
          <div className="card p-6">
            <div className="flex items-start gap-3">
              <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${read.lines.length ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}><Tick /></span>
              <div>
                <div className="font-semibold">{read.lines.length ? `We read your file: ${file?.name}` : `We couldn't find the usual columns in ${file?.name}`}</div>
                <div className="text-sm text-slate-500">{read.lines.length ? (matching ? "Using the columns you've matched below." : "We recognise this layout, so nothing to set up.") : "Tell us which column is which below. We'll remember it for next time."}</div>
                {!matching && read.lines.length > 0 && <button className="mt-1 text-xs font-semibold text-brand-700 underline" onClick={() => setMatching(true)}>Change which column is which</button>}
              </div>
            </div>
            {matching && (
              <div className="mt-5 rounded-xl border border-slate-200 p-4">
                <div className="mb-3 font-semibold">Which column is which?</div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {INPUT_FIELDS.filter((x) => x.key !== "total").map((x) => (
                    <div key={x.key}><label className="label">{x.label}{x.required ? " (needed)" : ""}</label>
                      <select className="input" value={cols[x.key] ?? ""} onChange={(e) => setCols({ ...cols, [x.key]: e.target.value })}>
                        <option value="">Not in my sheet</option>{headers.map((h) => <option key={h} value={h}>{h}</option>)}
                      </select></div>
                  ))}
                </div>
                <p className="mt-3 text-xs text-slate-500">{read.lines.length ? `${read.lines.length} pay lines read with these columns.` : "Choose at least the employee number and hours or pay columns."} We'll remember this for your next file.</p>
              </div>
            )}
            {wb.sheets.length > 1 && (
              <div className="mt-4 max-w-xs"><label className="label">Tab in your spreadsheet</label>
                <select className="input" value={sheetIdx} onChange={(e) => setSheetIdx(Number(e.target.value))}>{wb.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select>
              </div>
            )}
            {read.lines.length > 0 && (
              <>
                <div className="mt-5 grid grid-cols-3 gap-3">
                  <Fig label="People" value={read.people} />
                  <Fig label="Hours worked" value={read.hours.toLocaleString("en-GB", { maximumFractionDigits: 2 })} />
                  <Fig label="Gross pay" value={gbp(read.t.gross + (adj ? adj.lines.filter((l) => l.extra?.kind === "payment").reduce((a, l) => a + l.extra!.amount, 0) : 0))} />
                </div>
                {read.newPeople.length > 0 && !notNew && (
                  <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
                    <div className="font-semibold text-amber-900">{read.newPeople.length === 1 ? "1 person in this file isn't set up yet" : `${read.newPeople.length} people in this file aren't set up yet`}</div>
                    <p className="mt-1 text-amber-900">{read.newPeople.map((p) => `${p.name} (${p.ref})`).join(", ")}</p>
                    <p className="mt-2 font-medium text-slate-800">Do you want to add {read.newPeople.length === 1 ? "them" : "them all"} as new employees from this file?</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button className="btn-primary" onClick={() => setAdding(true)}>Yes, add {read.newPeople.length === 1 ? "them" : `these ${read.newPeople.length}`} as new employees</button>
                      <button className="btn-ghost" onClick={() => setNotNew(true)}>No, the employee numbers are wrong</button>
                    </div>
                  </div>
                )}
                {notNew && read.newPeople.length > 0 && <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-700">Correct the employee {read.newPeople.length === 1 ? "number" : "numbers"} in your spreadsheet and choose it again, or carry on and we'll flag {read.newPeople.length === 1 ? "it" : "them"} on the next screen.</p>}
                {read.missing.length > 0 && (
                  <div className="mt-5 rounded-xl bg-slate-50 p-4 text-sm">
                    <div className="mb-1.5 font-semibold">Compared with your staff list</div>
                    <ul className="space-y-1 text-slate-600">
                      {read.missing.length > 0 && <li>{read.missing.length} {read.missing.length === 1 ? "person" : "people"} not on this sheet: {read.missing.slice(0, 6).join(", ")}{read.missing.length > 6 ? ` and ${read.missing.length - 6} more` : ""}. We'll ask you about {read.missing.length === 1 ? "them" : "each"} next.</li>}
                    </ul>
                  </div>
                )}
                <div className="mt-5 rounded-xl border border-slate-200 p-4 text-sm">
                  {!adj ? (
                    <>
                      <div className="font-semibold">Salaries, expenses, deductions, leavers or changes?</div>
                      <p className="mt-1 text-slate-600">If you keep these in a separate spreadsheet, add it here too. Optional.</p>
                      <label className="mt-3 inline-block cursor-pointer rounded-lg bg-slate-100 px-3 py-2 font-semibold text-slate-700 hover:bg-slate-200">
                        Choose the sheet<input type="file" accept=".xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) pickAdj(f); }} />
                      </label>
                    </>
                  ) : (
                    <>
                      <div className="font-semibold">Also sending: {adjFile?.name}</div>
                      <ul className="mt-1 space-y-0.5 text-slate-600">
                        {adj.read.map((r) => <li key={r.sheet}>{r.sheet}: {r.items} {r.items === 1 ? "entry" : "entries"}</li>)}
                      </ul>
                      {(() => { const pay = adj.lines.filter((l) => l.extra?.kind === "payment").reduce((a, l) => a + l.extra!.amount, 0), ded = adj.lines.filter((l) => l.extra?.kind === "deduction").reduce((a, l) => a + l.extra!.amount, 0);
                        return <p className="mt-2 text-slate-700">Adds {gbp(pay)} of pay{ded ? ` and ${gbp(ded)} of deductions` : ""}.</p>; })()}
                      <button className="mt-2 text-xs font-semibold text-brand-700 underline" onClick={() => { setAdjFile(null); setAdjWb(null); }}>Remove</button>
                    </>
                  )}
                </div>
                <details className="mt-4 text-sm">
                  <summary className="cursor-pointer text-slate-500">Check against your own total (optional)</summary>
                  <div className="mt-2 max-w-xs"><input className="input" inputMode="decimal" placeholder="Your total gross pay, e.g. 75748.50" value={stated} onChange={(e) => setStated(e.target.value)} /></div>
                </details>
              </>
            )}
            {err && <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
            <div className="mt-6 flex flex-wrap gap-3">
              <button className="btn-primary btn-lg" disabled={busy || (matching && !read.lines.length)} onClick={submit}>{busy ? "Checking your payroll…" : "Check my payroll"}</button>
              <button className="btn-ghost" onClick={() => { setWb(null); setFile(null); }}>Wrong file, choose again</button>
              {onCancel && <button className="btn-ghost" onClick={onCancel}>Cancel</button>}
            </div>
          </div>
        )}
        {err && !wb && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      </div>
      {adding && file && wb && read && (
        <AddStarter clientId={client.id} staff={false} savedMap={client.config?.payrollFileStarterColumns}
          fromFile={{ file, wb, idx: sheetIdx, refs: read.newPeople.map((p) => p.ref), seed: { employeeRef: cols.employeeRef, forename: cols.forename, surname: cols.surname, fullName: cols.fullName } }}
          onClose={() => { setAdding(false); loadStaff(); }} onDone={loadStaff} />
      )}
      <aside className="card h-fit p-5 text-sm">
        <h3 className="font-semibold">What happens to my file?</h3>
        <p className="mt-2 text-slate-600">Only you and {bureau()} can see it. We check it against your staff records and minimum wage rules, then show you anything that needs a decision.</p>
        <p className="mt-2 text-slate-600">Nothing goes to payroll until you've sorted those and sent it.</p>
      </aside>
    </div>
  );
}

function Fig({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- Sort flagged items

const MISSING_KINDS = [
  { code: "MISSING_DOB", what: "date of birth", why: "We use it to check the right minimum wage rate and for pension assessment, and HMRC needs it." },
  { code: "MISSING_NI", what: "NI number", why: "HMRC needs it if they have one. They can still be paid without it." },
];
type Group = "must" | "details" | "confirm";
function groupOf(i: any): Group {
  if (i.severity === "blocker" && !answersFor(i.code, i.clearableBy).some((a) => a.form)) return "must";
  if (answersFor(i.code, i.clearableBy).some((a) => a.form)) return "details";
  return "confirm";
}
const GROUP_LABEL: Record<Group, { label: string; tone: string }> = {
  must: { label: "Must fix", tone: "bg-rose-50 text-rose-700" },
  details: { label: "Needs details", tone: "bg-brand-50 text-brand-700" },
  confirm: { label: "Please confirm", tone: "bg-amber-50 text-amber-800" },
};

function SortItems({ d, reload, onResend }: { d: any; reload: () => Promise<void>; onResend: () => void }) {
  const { run, issues } = d;
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const relevant = issues.filter((i: any) => i.severity !== "info" && (waitingOnClient(i) || i.clientAnswer || (i.clearableBy === "client" && i.status !== "open")));
  const order: Record<Group, number> = { must: 0, details: 1, confirm: 2 };
  relevant.sort((a: any, b: any) => order[groupOf(a)] - order[groupOf(b)]);
  const left = relevant.filter(waitingOnClient).length;
  const done = relevant.length - left;
  const ours = issues.filter((i: any) => i.status === "open" && i.severity !== "info" && !relevant.includes(i));
  const small = issues.filter((i: any) => i.severity === "info");
  const people = run.totals?.employees ?? 0;
  // Missing employee details come as one card per kind ("135 people have no date of birth"), not one per person.
  const missingGroups = MISSING_KINDS.map((k) => ({ ...k, items: relevant.filter((i: any) => i.code === k.code) })).filter((g) => g.items.length);
  const singles = relevant.filter((i: any) => !MISSING_KINDS.some((k) => k.code === i.code));
  const missingOpen = missingGroups.flatMap((g) => g.items).filter(waitingOnClient);
  const things = singles.length + missingGroups.length;
  // Only claim an area checked out when none of the items on this page are about it.
  const open = issues.filter((i: any) => i.severity !== "info" && i.status === "open");
  const hit = (re: RegExp) => open.some((i: any) => re.test(i.code));
  const checkedOut = [`${people} people`, !hit(/HOURS/) && "hours", !hit(/^HOLIDAY/) && "holiday", !hit(/^NMW/) && "minimum wage"].filter(Boolean) as string[];
  const acceptMissing = async (codes: string[]) => {
    setBusy(true); setErr("");
    try { await api(`/runs/${run.id}/accept-missing`, { json: { codes } }); await reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const send = async () => {
    setBusy(true); setErr("");
    try { await api(`/runs/${run.id}/submit`, { json: {} }); await reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight">{relevant.length ? `${things} thing${things > 1 ? "s" : ""} to sort before we run your payroll` : "Nothing to sort: your payroll checked out"}</h1>
          {checkedOut.length > 0 && <p className="mt-1 text-slate-600">{relevant.length ? "Everything else checked out" : "Checked"}: {checkedOut.join(", ")}.</p>}
        </div>
        {relevant.length > 0 && (
          <div>
            <div className="flex justify-between text-sm"><span className="font-medium">{done} of {relevant.length} sorted</span></div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-emerald-600 transition-all" style={{ width: `${(done / relevant.length) * 100}%` }} /></div>
          </div>
        )}
        {missingOpen.length > 0 && missingGroups.length > 1 && (
          <div className="card flex flex-wrap items-center justify-between gap-3 p-5 text-sm">
            <span className="text-slate-600">Don't have these details yet? Accept them as they are for this payroll. They stay on People for you to fill in later.</span>
            <button className="btn-ghost" disabled={busy} onClick={() => acceptMissing(missingGroups.map((g) => g.code))}>Accept all missing details</button>
          </div>
        )}
        {missingGroups.map((g) => {
          const open = g.items.filter(waitingOnClient);
          const names = g.items.map((i: any) => /\(([^)]+)\)/.exec(i.title)?.[1] ?? i.employeeRef);
          return (
            <div key={g.code} className="card p-6">
              <span className={`pill ${open.length ? "bg-brand-50 text-brand-700" : "bg-emerald-50 text-emerald-700"}`}>{open.length ? "Missing details" : "Accepted for this payroll"}</span>
              <div className="mt-2 font-semibold">{g.items.length === 1 ? `1 person has no ${g.what}` : `${g.items.length} people have no ${g.what}`}</div>
              <p className="mt-1 text-sm text-slate-600">{g.why}</p>
              <details className="mt-2 text-sm"><summary className="cursor-pointer text-slate-500">Show who</summary><p className="mt-1 text-slate-600">{names.join(", ")}</p></details>
              {open.length > 0 ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link className="btn-primary" href={`/clients/${run.clientId}/employees`}>Add them on People</Link>
                  <button className="btn-ghost" disabled={busy} onClick={() => acceptMissing([g.code])}>Accept {open.length === 1 ? "it" : `all ${open.length}`} as {open.length === 1 ? "it is" : "they are"} for this payroll</button>
                </div>
              ) : <p className="mt-2 text-sm text-emerald-700">Accepted for this payroll. Fill them in on People when you have them.</p>}
            </div>
          );
        })}
        {singles.map((i: any) => <ItemCard key={i.id} issue={i} run={run} reload={reload} onResend={onResend} />)}

        {ours.length > 0 && (
          <div className="card p-5">
            <div className="font-semibold">Your payroll team is handling {ours.length === 1 ? "one thing" : `${ours.length} things`}</div>
            <ul className="mt-2 space-y-1 text-sm text-slate-600">
              {ours.filter((i: any) => i.code !== "MISSING_BANK").map((i: any) => <li key={i.id}>{i.title}: {["BAD_BANK_FORMAT", "BANK_UNVERIFIED"].includes(i.code) ? "we'll do this with the employee directly." : "nothing for you to do."}</li>)}
              {(() => { const nb = ours.filter((i: any) => i.code === "MISSING_BANK"); return nb.length > 0 && <li>No bank details for {nb.length === 1 ? (/\(([^)]+)\)/.exec(nb[0].title)?.[1] ?? nb[0].employeeRef) : `${nb.length} people`}: we'll get them from the employee{nb.length === 1 ? "" : "s"} directly, or add them on People if you have them.</li>; })()}
            </ul>
          </div>
        )}
        {small.length > 0 && (
          <details className="card p-5">
            <summary className="cursor-pointer font-semibold">{small.length} small thing{small.length > 1 ? "s" : ""} we noticed or fixed for you</summary>
            <ul className="mt-2 space-y-1.5 text-sm text-slate-600">{small.map((i: any) => <li key={i.id}><span className="font-medium text-ink">{i.title}.</span> {i.detail}</li>)}</ul>
          </details>
        )}

        <div className="card flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="text-sm text-slate-600">{left ? "Sort the items above first, or message us if you're stuck." : "All sorted. Complete it and we'll run it, then send you the final figures to approve."}</div>
          <button className="btn-primary btn-lg" disabled={left > 0 || busy} onClick={send}>{busy ? "Completing…" : "Complete payroll"}</button>
        </div>
        {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      </div>
      <aside className="space-y-4">
        <div className="card p-5 text-sm">
          <h3 className="font-semibold">Need to change the hours?</h3>
          <p className="mt-2 text-slate-600">Send the whole sheet again. We re-check it and keep what you've already answered.</p>
          <button className="btn-ghost mt-3 w-full" onClick={onResend}>Send a new version</button>
        </div>
        <div className="card p-5 text-sm">
          <h3 className="font-semibold">Hours due</h3>
          <p className="mt-1 text-slate-600">{dueShort(run.dataDueAt)}</p>
          <p className="mt-3 text-xs text-slate-500">Staff paid {dayLong(run.payDate)}.</p>
        </div>
      </aside>
    </div>
  );
}

function ItemCard({ issue: i, run, reload, onResend }: { issue: any; run: any; reload: () => Promise<void>; onResend: () => void }) {
  const [form, setForm] = useState<ClientAnswer["form"] | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const g = groupOf(i);
  const waiting = waitingOnClient(i);
  const answers = answersFor(i.code, i.clearableBy);
  const call = async (path: string, json: unknown) => {
    setBusy(true); setErr("");
    try { await (json instanceof FormData ? api(path, { method: "POST", body: json }) : api(path, { json })); setForm(null); await reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const choose = (a: ClientAnswer) => {
    if (a.effect === "resend") return onResend();
    if (a.form) return setForm(a.form);
    return call(`/issues/${i.id}/answer`, { answer: a.label });
  };
  const sortedText = i.clientAnswer ?? i.resolution;
  return (
    <div className={`card p-5 ${waiting ? "" : "bg-slate-50/60"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className={`pill ${GROUP_LABEL[g].tone}`}>{GROUP_LABEL[g].label}</span>
          <h3 className="mt-2 font-semibold">{i.title}</h3>
          {waiting && <p className="mt-1 text-sm text-slate-600">{i.detail}</p>}
        </div>
      </div>
      {waiting && !form && (
        <div className="mt-4 flex flex-wrap gap-2">
          {answers.map((a, k) => <button key={a.label} disabled={busy} className={k === 0 && a.effect !== "resend" ? "btn-primary" : "btn-ghost"} onClick={() => choose(a)}>{a.label}</button>)}
          {answers.length === 0 && <Link className="btn-ghost" href={`/clients/${run.clientId}/messages`}>Message us about this</Link>}
        </div>
      )}
      {waiting && form === "starter" && <StarterForm issue={i} busy={busy} onCancel={() => setForm(null)} onSave={(v) => call(`/issues/${i.id}/starter`, v)} />}
      {waiting && (form === "dob" || form === "ni") && <DetailForm kind={form} busy={busy} onCancel={() => setForm(null)} onSave={(v) => call(`/issues/${i.id}/details`, v)} />}
      {!waiting && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          <span className="flex items-center gap-2"><Tick /> Sorted: {sortedText}{i.clientAnswerBy ? `, by ${i.clientAnswerBy}` : ""}{i.clientAnswerAt ? `, ${dateTime(i.clientAnswerAt)}` : ""}.{i.code === "NOT_IN_MASTER" ? " Your payroll team will confirm the bank details with them." : ""}</span>
          {i.status !== "signed_off" && <button className="text-xs font-semibold underline" disabled={busy} onClick={() => call(`/issues/${i.id}/unanswer`, {})}>Undo</button>}
        </div>
      )}
      {err && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
    </div>
  );
}

function StarterForm({ issue, busy, onSave, onCancel }: { issue: any; busy: boolean; onSave: (v: unknown) => void; onCancel: () => void }) {
  const guess = /\(([^)]+)\)/.exec(issue.title)?.[1]?.split(" ") ?? [];
  const [v, setV] = useState({ forename: guess[0] ?? "", surname: guess.slice(1).join(" "), dateOfBirth: "", niNumber: "", startDate: "", sortCode: "", accountNumber: "" });
  const [pdf, setPdf] = useState<{ file: File; c: StarterChecklist } | null>(null);
  const f = (k: keyof typeof v) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value }) });
  const read = (file: File, c: StarterChecklist) => {
    setPdf({ file, c });
    setV({ ...v, forename: c.forenames || v.forename, surname: c.surname || v.surname, dateOfBirth: c.dateOfBirth ?? v.dateOfBirth, niNumber: c.niNumber || v.niNumber, startDate: c.startDate ?? v.startDate });
  };
  const submit = () => {
    const body = { ...v, startDate: v.startDate || undefined, checklist: pdf ? { ...pick(pdf.c), fromPdf: true } : undefined };
    if (!pdf) return onSave(body);
    const fd = new FormData();
    fd.set("data", JSON.stringify(body));
    fd.set("file", pdf.file);
    onSave(fd);
  };
  return (
    <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      {!pdf ? <ChecklistDrop onRead={read} /> : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-sm"><span className="font-semibold">Read from {pdf.file.name}. Check everything below against the form.</span><button type="button" className="text-xs font-semibold underline" onClick={() => setPdf(null)}>Remove</button></div>
          <ChecklistAnswers c={pdf.c} />
        </div>
      )}
      <p className="text-xs text-slate-500">These go straight to your payroll team and are never shown in full again. We confirm bank details with the employee before paying them.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label">First name</label><input className="input" required {...f("forename")} /></div>
        <div><label className="label">Last name</label><input className="input" required {...f("surname")} /></div>
        <div><label className="label">Date of birth</label><input className="input" type="date" required {...f("dateOfBirth")} /></div>
        <div><label className="label">NI number (if they have one)</label><input className="input" placeholder="AB123456C" {...f("niNumber")} /></div>
        <div><label className="label">Start date</label><input className="input" type="date" {...f("startDate")} /></div>
        <div className="hidden sm:block" />
        <div><label className="label">Sort code</label><input className="input" inputMode="numeric" placeholder="00-00-00" required {...f("sortCode")} /></div>
        <div><label className="label">Account number</label><input className="input" inputMode="numeric" placeholder="8 digits" required {...f("accountNumber")} /></div>
      </div>
      <div className="flex gap-2"><button className="btn-primary" disabled={busy}>{pdf ? "Confirm and save" : "Save details"}</button><button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

/** The checklist answers the server keeps (names, dates and NI come from the form fields above, which may have been corrected). */
const pick = (c: StarterChecklist) => ({ gender: c.gender, address: c.address, postcode: c.postcode, country: c.country, statement: c.statement, studentLoanExempt: c.studentLoanExempt, loanPlans: c.loanPlans, declarationDate: c.declarationDate });

function DetailForm({ kind, busy, onSave, onCancel }: { kind: "dob" | "ni"; busy: boolean; onSave: (v: any) => void; onCancel: () => void }) {
  const [val, setVal] = useState("");
  return (
    <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); onSave(kind === "dob" ? { dateOfBirth: val } : { niNumber: val }); }}>
      <div><label className="label">{kind === "dob" ? "Date of birth" : "NI number"}</label><input className="input" required type={kind === "dob" ? "date" : "text"} placeholder={kind === "ni" ? "QQ123456C" : undefined} value={val} onChange={(e) => setVal(e.target.value)} /></div>
      <button className="btn-primary" disabled={busy}>Save</button><button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
    </form>
  );
}

// ---------------------------------------------------------------- With the bureau

function Running({ d, onResend }: { d: any; onResend?: () => void }) {
  const { run, client } = d;
  const t = run.totals;
  return (
    <div className="space-y-5">
      <section className="card p-7">
        <h1 className="text-[26px] font-bold tracking-tight">We're running your payroll</h1>
        <p className="mt-1.5 text-slate-600">Nothing for you to do. We'll ask you to approve it by {dueShort(run.approveBy)}, and staff are paid {dayLong(run.payDate)}.</p>
        <div className="mt-6"><Tracker current={clientStep(run)} steps={[{ title: "Send hours", sub: "Done" }, { title: "Sort anything we flag", sub: "Done" }, { title: "Approve the payroll", sub: "We're running it" }, { title: "Staff paid", sub: dayShort(run.payDate) }]} /></div>
      </section>
      {t && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Fig label="People" value={t.employees} /><Fig label="Gross pay you sent" value={gbp(t.gross)} /><Fig label="Version" value={run.version} hint={run.sourceFileName} />
        </div>
      )}
      <div className="card flex flex-wrap items-center justify-between gap-3 p-5 text-sm">
        <span className="text-slate-600">Need to change something?{onResend ? " You can still send a new version." : " Message us and we'll sort it before pay day."}</span>
        <div className="flex gap-2">
          {onResend && <button className="btn-ghost" onClick={onResend}>Send a new version</button>}
          <Link className="btn-ghost" href={`/clients/${client.id}/messages`}>Message us</Link>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Approve

function Approve({ d, reload }: { d: any; reload: () => Promise<void> }) {
  const { user } = useSession();
  const { run, client, comparison } = d;
  const [querying, setQuerying] = useState(false);
  const [q, setQ] = useState("");
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const rt = run.reconciliation?.totals;
  const people = run.reconciliation?.rows.length ?? run.totals?.employees;
  const gross = rt?.sageGross ?? run.totals?.gross;
  const net = rt?.sageNet ?? (run.netPay ? Number(run.netPay) : null);
  // Employer NI and pension only come from Sage's Payment Summary Part 2. Without it, leave the totals that need them
  // blank rather than show a "total cost" that is really just gross pay.
  const hasPart2 = !!rt && (rt.employerNic !== 0 || rt.employerPension !== 0);
  const erCost = hasPart2 ? rt.employerNic + rt.employerPension : null;
  const pension = hasPart2 ? rt.employeePension + rt.employerPension : !rt && run.pensionTotal ? Number(run.pensionTotal) : null;
  const hmrc = hasPart2 ? rt.paye + rt.employeeNic + rt.employerNic : null;
  const approved = !!run.clientApprovedAt || run.status === "completed";
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(""); try { await fn(); await reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const changes: { text: string; amount?: string }[] = [];
  if (comparison) {
    if (comparison.joined.length) changes.push({ text: `${comparison.joined.length} new: ${comparison.joined.map((p: any) => p.name).join(", ")}` });
    if (comparison.notPaid.length) changes.push({ text: `${comparison.notPaid.length} not paid this time: ${comparison.notPaid.map((p: any) => p.name).join(", ")}` });
    const diff = comparison.grossNow - comparison.grossBefore;
    if (comparison.grossBefore) changes.push({ text: `Gross pay ${diff >= 0 ? "up" : "down"} from ${gbp(comparison.grossBefore)} to ${gbp(comparison.grossNow)}`, amount: `${diff >= 0 ? "+" : ""}${((diff / comparison.grossBefore) * 100).toFixed(1)}%` });
  }
  const reports = d.documents.filter((x: any) => x.kind !== "source");
  const perPerson: any[] = [...(run.sageSummary ?? [])].sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[26px] font-bold tracking-tight">{run.status === "completed" ? "Paid and filed" : approved ? "Approved. Thank you" : "Your payroll is ready to approve"}</h1>
          {!approved && run.approveBy && <Deadline tone={new Date(run.approveBy) < new Date() ? "rose" : "amber"}>Approve by {dueShort(run.approveBy)}</Deadline>}
        </div>
        {approved && (
          <div className="flex items-start gap-3 rounded-2xl bg-emerald-50 p-5 text-emerald-900">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white"><Tick /></span>
            <div><div className="font-semibold">Approved{run.clientApprovedBy ? ` by ${run.clientApprovedBy}` : ""}{run.clientApprovedAt ? `, ${dateTime(run.clientApprovedAt)}` : ""}</div><div className="text-sm">Staff {run.status === "completed" ? "were" : "will be"} paid on {dayLong(run.payDate)}. Payslips and reports are below.</div></div>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Fig label="People paid" value={people} />
          <Fig label="Gross pay" value={gbp(gross)} />
          <Fig label="Take-home to staff" value={gbp(net)} />
          <Fig label="Total cost to you" value={erCost !== null ? gbp((gross ?? 0) + erCost) : "–"} hint={erCost !== null ? "incl. employer NI and pension" : undefined} />
        </div>
        <div className="card p-5">
          <h3 className="font-semibold">{approved ? "Payslips and reports" : "Check your payslips and payment report"}</h3>
          {!approved && <p className="mt-1 text-sm text-slate-600">These are the reports from this payroll. Open them and check them before you approve.</p>}
          <div className="mt-3">{reports.length ? <Documents run={run} docs={reports} staff={false} reload={reload} /> : <p className="text-sm text-slate-500">Your payroll team will add them here.</p>}</div>
          {perPerson.length > 0 && (
            <details className="mt-4 text-sm"><summary className="cursor-pointer font-semibold text-brand-700">See pay for each person ({perPerson.length})</summary>
              <div className="mt-2 max-h-96 overflow-auto"><table className="w-full whitespace-nowrap tabular-nums">
                <thead className="sticky top-0 bg-white text-left text-xs text-slate-500"><tr><th className="py-1.5 pr-3">Ref</th><th className="pr-3">Name</th><th className="pr-3 text-right">Gross</th><th className="pr-3 text-right">Tax</th><th className="pr-3 text-right">NI</th><th className="pr-3 text-right">Pension</th><th className="pr-3 text-right">Student loan</th><th className="text-right">Take-home</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{perPerson.map((r: any) => (
                  <tr key={r.employeeRef}><td className="py-1.5 pr-3 text-slate-500">{r.employeeRef}</td><td className="pr-3">{r.name}</td><td className="pr-3 text-right">{gbp(r.gross)}</td><td className="pr-3 text-right">{gbp(r.paye)}</td><td className="pr-3 text-right">{gbp(r.employeeNic)}</td><td className="pr-3 text-right">{gbp(r.employeePension)}</td><td className="pr-3 text-right">{r.studentLoan ? gbp(r.studentLoan) : "–"}</td><td className="text-right font-semibold">{gbp(r.net)}</td></tr>
                ))}</tbody>
              </table></div>
            </details>
          )}
        </div>
        {changes.length > 0 && (
          <div className="card p-5">
            <h3 className="font-semibold">What changed since last {periodName(client.config?.payFrequency)}</h3>
            <ul className="mt-2 divide-y divide-slate-100 text-sm">{changes.map((c, k) => <li key={k} className="flex justify-between gap-4 py-2.5"><span>{c.text}</span>{c.amount && <span className="tabular-nums text-slate-500">{c.amount}</span>}</li>)}</ul>
          </div>
        )}
        <div className="card p-5">
          <h3 className="font-semibold">Money you need to have ready</h3>
          <dl className="mt-2 divide-y divide-slate-100 text-sm">
            <div className="flex justify-between py-2.5"><dt>Wages, leave your bank before {dayShort(run.payDate)}</dt><dd className="font-semibold tabular-nums">{gbp(net)}</dd></div>
            {pension !== null && <div className="flex justify-between py-2.5"><dt>Pension contributions</dt><dd className="font-semibold tabular-nums">{gbp(pension)}</dd></div>}
            {hmrc !== null && <div className="flex justify-between py-2.5"><dt>Tax and NI to HMRC, due {date(hmrcDue(run.payDate))}</dt><dd className="font-semibold tabular-nums">{gbp(hmrc)}</dd></div>}
          </dl>
        </div>
        {!approved && (
          <div className="card p-5">
            {querying ? (
              sent ? <p className="text-sm text-emerald-800">Sent. Your payroll team sees it straight away and will be in touch before pay day.</p> : (
                <div>
                  <label className="label">What isn't right?</label>
                  <textarea className="input h-24" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Maria's tronc looks too low" autoFocus />
                  <div className="mt-3 flex gap-2">
                    <button className="btn-primary" disabled={busy || q.trim().length < 3} onClick={() => act(async () => { await api(`/runs/${run.id}/query`, { json: { body: q } }); setSent(true); })}>Send to {bureau()}</button>
                    <button className="btn-ghost" onClick={() => setQuerying(false)}>Cancel</button>
                  </div>
                </div>
              )
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-4">
                <p className="max-w-md text-sm text-slate-600">Approving confirms these figures, {user?.name.split(" ")[0]}. We then pay your staff and report to HMRC.</p>
                <div className="flex gap-2">
                  <button className="btn-ghost" onClick={() => setQuerying(true)}>Something's not right</button>
                  <button className="btn-go btn-lg" disabled={busy} onClick={() => act(() => api(`/runs/${run.id}/client-approve`, { json: {} }))}>Approve payroll</button>
                </div>
              </div>
            )}
          </div>
        )}
        {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
      </div>
      <aside className="space-y-4">
        <details className="card p-5 text-sm"><summary className="cursor-pointer font-semibold">Messages about this payroll</summary><div className="mt-3"><Messages clientId={client.id} runId={run.id} /></div></details>
      </aside>
    </div>
  );
}
