import { useMemo, useState } from "react";
import { api } from "../api";
import type { StarterChecklist } from "../../engine/starterChecklist";
import { guessHeaderRow } from "../../engine/mapping";
import { STARTER_COLUMNS, matchStarterColumns, rowToStarter, savedColumns, type StarterColumn, type StarterColumnMap } from "../../engine/starterSheet";
import { Modal } from "./ui";
import { ChecklistAnswers, PdfPages } from "./StarterChecklist";
import { Dropzone } from "./journey";
import { readStarterPdf } from "./starterPdf";
import { readWorkbook, type Cell, type ParsedWorkbook } from "./sheet";

const blank = { employeeRef: "", forename: "", surname: "", dateOfBirth: "", niNumber: "", startDate: "", sortCode: "", accountNumber: "" };
type Values = typeof blank;
/** One starter to check: from a checklist PDF, or from a spreadsheet row. */
type Item = {
  name: string; file?: File; row?: { headers: string[]; cells: Cell[]; rowNo: number; map: StarterColumnMap };
  c?: StarterChecklist; error?: string; state: "todo" | "added" | "skipped"; v?: Values; checked?: boolean;
};
const isSheet = (f: File) => /\.(xlsx|xls|csv)$/i.test(f.name);
const isPdf = (f: File) => /\.pdf$/i.test(f.name) || f.type === "application/pdf";
const headingsOf = (d: Cell[][], hr: number) => (d[hr] ?? []).map((c, i) => [d[hr - 1]?.[i], c].filter((x) => x !== null && x !== undefined && String(x).trim()).join(" ").trim());

/** Add new starters from checklist PDFs or a spreadsheet, checking and confirming each person in turn. */
/** New people found in a payroll (hours) file: add them from their rows in that same file. */
export type FromPayrollFile = { file: File; wb: ParsedWorkbook; idx: number; refs: string[]; seed: Partial<Record<StarterColumn, string>> };
const refKey = (v: unknown) => String(v ?? "").trim().replace(/\.0+$/, "").toUpperCase();

export function AddStarter({ clientId, staff, savedMap, lateNote, fromFile, onClose, onDone }: { clientId: string; staff: boolean; lateNote?: string; savedMap?: Partial<Record<StarterColumn, string>>; fromFile?: FromPayrollFile; onClose: () => void; onDone: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [at, setAt] = useState(-1);
  const [reading, setReading] = useState(0);
  const [manual, setManual] = useState(false);
  // From a payroll file: the employee number and name columns are already known from the hours layout.
  const saved = fromFile ? { ...savedMap, ...fromFile.seed } : savedMap;
  const [sheet, setSheet] = useState<{ file: File; wb: ParsedWorkbook; idx: number; map: StarterColumnMap } | null>(() => {
    if (!fromFile) return null;
    const d = fromFile.wb.sheets[fromFile.idx].data;
    return { file: fromFile.file, wb: fromFile.wb, idx: fromFile.idx, map: matchStarterColumns(headingsOf(d, guessHeaderRow(d)), saved) };
  });
  const [v, setV] = useState(blank);
  const [checked, setChecked] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const cur = at >= 0 ? items[at] : null;
  const f = (k: keyof Values) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value }) });

  const open = (list: Item[], i: number) => {
    const it = list[i], c = it?.c;
    setAt(i); setChecked(!!it?.checked); setErr("");
    setV(it?.v ?? (c ? { ...blank, forename: c.forenames, surname: c.surname, dateOfBirth: c.dateOfBirth ?? "", niNumber: c.niNumber, startDate: c.startDate ?? "" } : blank));
  };
  /** Slide to another starter, keeping what was typed on this one. */
  const go = (i: number) => {
    const list = items.map((x, k) => (k === at && x.state === "todo" ? { ...x, v, checked } : x));
    setItems(list); open(list, i);
  };
  const start = (list: Item[]) => { setItems(list); const first = list.findIndex((x) => x.c); if (first >= 0) open(list, first); else setAt(-2); };
  const readable = items.map((x, i) => [x, i] as const).filter(([x]) => x.c).map(([, i]) => i);
  const pos = readable.indexOf(at);

  const take = async (files: File[]) => {
    const book = files.find(isSheet);
    if (book) {
      const wb = await readWorkbook(book);
      const idx = Math.max(0, wb.sheets.findIndex((s) => /starter|new|data entry/i.test(s.name)));
      const d = wb.sheets[idx].data;
      setSheet({ file: book, wb, idx, map: matchStarterColumns(headingsOf(d, guessHeaderRow(d)), saved) });
      return;
    }
    const pdfs = files.filter(isPdf).slice(0, 50);
    if (!pdfs.length) { setErr("Drop starter checklist PDFs or a spreadsheet (.xlsx or .csv)."); return; }
    setReading(pdfs.length); setErr("");
    const list: Item[] = [];
    for (const file of pdfs) {
      try { const r = await readStarterPdf(file); list.push(r.ok ? { name: file.name, file, c: r.checklist, state: "todo" } : { name: file.name, file, error: r.reason, state: "skipped" }); }
      catch { list.push({ name: file.name, file, error: "Couldn't read this PDF.", state: "skipped" }); }
    }
    setReading(0); start(list);
  };

  // Spreadsheet: confirm which column is which, then every row with a name becomes a starter to check.
  const sd = sheet ? sheet.wb.sheets[sheet.idx].data : [];
  const hr = useMemo(() => (sd.length ? guessHeaderRow(sd) : 0), [sd]);
  const headers = useMemo(() => headingsOf(sd, hr), [sd, hr]);
  const wanted = useMemo(() => new Set(fromFile?.refs.map(refKey)), [fromFile]);
  const sheetRows = useMemo(() => {
    if (!sheet) return [];
    const rows = sd.map((cells, i) => ({ cells, rowNo: i + 1 })).slice(hr + 1).map((r) => ({ ...r, s: rowToStarter(r.cells, sheet.map) }));
    if (!fromFile) return rows.filter((r) => r.s.values.forename || r.s.values.surname);
    // Payroll file: only the people not set up yet, once each (someone working at two sites has two rows).
    const seen = new Set<string>();
    return rows.filter((r) => { const k = refKey(r.s.values.employeeRef); if (!wanted.has(k) || seen.has(k)) return false; seen.add(k); return true; });
  }, [sheet, sd, hr, fromFile, wanted]);
  const useSheet = async () => {
    if (!sheet) return;
    // Remembered for next time; a payroll file's layout is kept apart from the client's starter spreadsheet layout.
    api(`/clients/${clientId}/starter-columns`, { json: { columns: savedColumns(headers, sheet.map), ...(fromFile ? { kind: "payrollFile" } : {}) } }).catch(() => {});
    const list: Item[] = sheetRows.map((r) => ({ name: `${r.s.values.forename} ${r.s.values.surname}`.trim(), c: r.s.checklist, v: r.s.values, state: "todo", row: { headers, cells: r.cells, rowNo: r.rowNo, map: sheet.map } }));
    setSheet(null); start(list);
  };

  const next = (list: Item[]) => {
    const n = list.findIndex((x, i) => i > at && x.state === "todo" && x.c);
    const any = n >= 0 ? n : list.findIndex((x) => x.state === "todo" && x.c);
    if (any >= 0) open(list, any); else setAt(-2);
  };
  const mark = (state: Item["state"]) => { const list = items.map((x, i) => (i === at ? { ...x, state } : x)); setItems(list); next(list); };
  const save = async () => {
    setBusy(true); setErr("");
    const c = cur?.c;
    const body = { ...v, startDate: v.startDate || null, dateOfBirth: v.dateOfBirth || null, checklist: c ? { gender: c.gender, address: c.address, postcode: c.postcode, country: c.country, statement: c.statement, studentLoanExempt: c.studentLoanExempt, loanPlans: c.loanPlans, declarationDate: c.declarationDate, fromPdf: !!cur?.file } : undefined };
    const fd = new FormData();
    fd.set("data", JSON.stringify(body));
    if (cur?.file) fd.set("file", cur.file);
    try { await api(`/clients/${clientId}/employees/starter`, { method: "POST", body: fd }); onDone(); if (cur) mark("added"); else onClose(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const fields = (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label">{staff ? "Employee ref (Sage)" : "Employee number"}</label><input className="input read-only:bg-slate-50" required readOnly={!!fromFile} title={fromFile ? "Same number as in your payroll file, so their hours match up" : undefined} {...f("employeeRef")} /></div>
        <div className="hidden sm:block" />
        <div><label className="label">First names</label><input className="input" required {...f("forename")} /></div>
        <div><label className="label">Last name</label><input className="input" required {...f("surname")} /></div>
        <div><label className="label">Date of birth</label><input className="input" type="date" {...f("dateOfBirth")} /></div>
        <div><label className="label">NI number</label><input className="input" placeholder="AB123456C" {...f("niNumber")} /></div>
        <div><label className="label">Start date</label><input className="input" type="date" {...f("startDate")} /></div>
        <div className="hidden sm:block" />
        <div><label className="label">Sort code (optional)</label><input className="input" inputMode="numeric" {...f("sortCode")} /></div>
        <div><label className="label">Account number (optional)</label><input className="input" inputMode="numeric" {...f("accountNumber")} /></div>
      </div>
      {(v.sortCode || v.accountNumber || !staff) && <p className="text-xs text-amber-800">{staff ? "Bank details entered here are held back from payment until someone phones the employee to confirm them." : "We phone the employee to confirm bank details before we pay them."}</p>}
      {cur?.c && <ChecklistAnswers c={cur.c} fromSheet={!!cur.row} />}
      {cur && <p className="text-xs text-slate-500">Check the details against the {cur.row ? "spreadsheet row" : "checklist"} on the left, then confirm. Anything missing can be added later from People.</p>}
      {err && <p className="text-sm text-rose-600">{err}</p>}
      <div className="flex justify-end gap-2">
        {cur && readable.length > 1 ? <button type="button" className="btn-ghost" onClick={() => mark("skipped")}>Skip this one</button> : <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>}
        <button className="btn-primary" disabled={busy}>{cur && items.filter((x) => x.state === "todo" && x.c).length > 1 ? "Confirm and go to next" : cur ? "Confirm and add" : "Add starter"}</button>
      </div>
    </form>
  );

  const progress = items.length > 1 && (
    <div className="mb-4 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
      {items.map((x, i) => (
        <button type="button" key={i} disabled={!x.c} onClick={() => go(i)} title={x.error ?? x.name} className={`pill ${i === at ? "bg-brand-600 text-white" : x.state === "added" ? "bg-emerald-100 text-emerald-800" : x.error ? "bg-rose-100 text-rose-800" : x.state === "skipped" ? "bg-slate-200 text-slate-600" : "bg-slate-100 text-slate-700"}`}>
          {x.state === "added" ? "✓ " : ""}{x.c && !x.row ? `${x.c.forenames.split(" ")[0]} ${x.c.surname}`.trim() || x.name : x.name}
        </button>
      ))}
    </div>
  );
  const done = at === -2 && items.length > 0;
  const mapped = (i: number) => STARTER_COLUMNS.find((c) => cur?.row?.map[c.key] === i)?.label;

  return (
    <Modal wide={!!cur || !!sheet} title={fromFile && !items.length ? "Add the new people from your payroll file" : items.length > 1 ? `Add new starters (${items.filter((x) => x.state === "added").length} of ${readable.length} added)` : "Add a new starter"} onClose={onClose}>
      {lateNote && <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">{lateNote}</p>}
      {progress}
      {cur ? (
        <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
          <div className="max-h-[75vh] overflow-y-auto rounded-xl bg-slate-100 p-3">
            {cur.file ? <PdfPages key={at} file={cur.file} /> : cur.row && (
              <div className="rounded-lg bg-white p-4">
                <p className="mb-3 text-sm font-semibold">Row {cur.row.rowNo} of the spreadsheet</p>
                <table className="w-full text-sm"><tbody className="divide-y divide-slate-100">
                  {cur.row.headers.map((h, i) => {
                    const val = cur.row!.cells[i];
                    if (!h && (val === null || val === undefined || val === "")) return null;
                    return <tr key={i} className={mapped(i) ? "" : "text-slate-400"}><td className="py-1.5 pr-3 align-top">{h || "(no heading)"}{mapped(i) && <span className="block text-[11px] text-brand-600">→ {mapped(i)}</span>}</td><td className="py-1.5 font-medium">{val instanceof Date ? val.toLocaleDateString("en-GB") : String(val ?? "")}</td></tr>;
                  })}
                </tbody></table>
              </div>
            )}
          </div>
          <div>
            {readable.length > 1 && (
              <div className="mb-4 flex items-center justify-between text-sm">
                <button type="button" className="btn-ghost !py-1" disabled={pos <= 0} onClick={() => go(readable[pos - 1])}>← Previous</button>
                <span className="font-semibold">{cur.row ? "Starter" : "Checklist"} {pos + 1} of {readable.length}{cur.state === "added" ? " (added)" : ""}</span>
                <button type="button" className="btn-ghost !py-1" disabled={pos >= readable.length - 1} onClick={() => go(readable[pos + 1])}>Next →</button>
              </div>
            )}
            {cur.state === "added" ? <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Added. Use Next to carry on.</p> : fields}
          </div>
        </div>
      ) : sheet ? (
        <div className="space-y-4">
          {fromFile
            ? <p className="text-sm text-slate-600">We'll add the new people in <b>{sheet.file.name}</b> from their rows. Any other details in the file (date of birth, NI number, address, bank) are picked up too. Check we've matched the columns right; we'll remember it for next time.</p>
            : <p className="text-sm text-slate-600"><b>{sheet.file.name}</b>: check we've matched the columns right. We'll remember this for your next sheet.</p>}
          {!fromFile && sheet.wb.sheets.length > 1 && <select className="input max-w-xs" value={sheet.idx} onChange={(e) => { const idx = Number(e.target.value); const d = sheet.wb.sheets[idx].data; setSheet({ ...sheet, idx, map: matchStarterColumns(headingsOf(d, guessHeaderRow(d)), saved) }); }}>{sheet.wb.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select>}
          <div className="grid gap-3 md:grid-cols-3">
            {STARTER_COLUMNS.map((c) => (
              <div key={c.key}><label className="label">{c.label}</label>
                <select className="input" value={sheet.map[c.key] ?? ""} onChange={(e) => { const m = { ...sheet.map }; if (e.target.value === "") delete m[c.key]; else m[c.key] = Number(e.target.value); setSheet({ ...sheet, map: m }); }}>
                  <option value="">Not in the sheet</option>{headers.map((h, i) => h && <option key={i} value={i}>{h}</option>)}
                </select></div>
            ))}
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-slate-600">{fromFile && sheetRows.length < wanted.size ? `${sheetRows.length} of ${wanted.size} new people found with these columns. ` : `${sheetRows.length} ${fromFile ? "new " : ""}${sheetRows.length === 1 ? "person" : "people"} found. `}You'll check each one next.</span>
            <div className="flex gap-2"><button className="btn-ghost" onClick={() => (fromFile ? onClose() : setSheet(null))}>{fromFile ? "Cancel" : "Back"}</button><button className="btn-primary" disabled={!sheetRows.length || sheet.map.employeeRef === undefined} onClick={useSheet}>{sheet.map.employeeRef === undefined ? "Match the employee number column" : `Check ${sheetRows.length} starter${sheetRows.length === 1 ? "" : "s"}`}</button></div>
          </div>
        </div>
      ) : done ? (
        <div className="space-y-3 text-sm">
          <p className="font-semibold">{items.filter((x) => x.state === "added").length} added.{fromFile ? " Anything still missing for them is listed on People, where you can fill it in now or later." : ""}</p>
          {items.filter((x) => x.error).length > 0 && <div className="rounded-lg bg-amber-50 p-3 text-amber-900"><p className="font-semibold">These couldn't be read, so add them by typing the details:</p><ul className="mt-1 list-disc pl-5">{items.filter((x) => x.error).map((x) => <li key={x.name}>{x.name}: {x.error}</li>)}</ul></div>}
          {items.some((x) => x.state === "skipped" && !x.error) && <p className="text-slate-600">Skipped: {items.filter((x) => x.state === "skipped" && !x.error).map((x) => x.name).join(", ")}</p>}
          <div className="flex justify-end gap-2">{!fromFile && <button className="btn-ghost" onClick={() => { setItems([]); setAt(-1); setManual(true); }}>Type one in</button>}<button className="btn-primary" onClick={onClose}>Done</button></div>
        </div>
      ) : manual ? fields : reading ? (
        <div className="rounded-2xl border-2 border-dashed border-brand-300 bg-brand-50/40 px-6 py-8 text-center text-sm text-slate-600">Reading {reading} checklist{reading > 1 ? "s" : ""}…</div>
      ) : (
        <div className="space-y-3">
          <Dropzone accept="application/pdf,.pdf,.xlsx,.xls,.csv" multiple onFiles={take} title="Drop starter checklists or a spreadsheet" hint="One or several HMRC starter checklist PDFs, or a spreadsheet with one row per person. You check each person before they're added." />
          {err && <p className="text-sm text-rose-600">{err}</p>}
          <button className="text-sm font-semibold underline" onClick={() => setManual(true)}>Just one person? Type the details in</button>
        </div>
      )}
    </Modal>
  );
}
