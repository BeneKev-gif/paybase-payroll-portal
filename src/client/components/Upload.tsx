import { useRef, useState } from "react";
import { readWorkbook, type ParsedWorkbook } from "./sheet";

export function UploadPanel({ runId, onDone, compact }: { runId: string; onDone: () => void; compact?: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [wb, setWb] = useState<ParsedWorkbook | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [stated, setStated] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const pick = async (f: File) => {
    setErr(""); setFile(f);
    try { const w = await readWorkbook(f); setWb(w); setSheetIdx(0); } catch { setErr("Could not read that file. Upload an Excel (.xlsx) or CSV file."); }
  };
  const submit = async () => {
    if (!file || !wb) return;
    setBusy(true); setErr("");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("sheet", JSON.stringify(wb.sheets[sheetIdx].data));
    if (stated) fd.append("statedGross", stated);
    const res = await fetch(`/api/runs/${runId}/upload`, { method: "POST", body: fd });
    const data = (await res.json()) as { error?: string };
    setBusy(false);
    if (!res.ok) { setErr(data.error ?? "Upload failed"); return; }
    setFile(null); setWb(null); setStated(""); onDone();
  };

  return (
    <div className={compact ? "" : "card p-6"}>
      {!compact && <h2 className="mb-1 font-semibold">Upload payroll data</h2>}
      {!compact && <p className="mb-4 text-sm text-slate-500">Upload the report from your system exactly as it comes out. We map the columns and run every check in seconds.</p>}
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files[0]) pick(e.dataTransfer.files[0]); }}
        onClick={() => input.current?.click()}
        className={`cursor-pointer rounded-2xl border-2 border-dashed p-8 text-center transition ${drag ? "border-brand-500 bg-brand-50" : "border-slate-300 hover:border-brand-400 hover:bg-slate-50"}`}>
        <div className="text-3xl">📄</div>
        <div className="mt-2 text-sm font-semibold">{file ? file.name : "Drop your Excel or CSV file here"}</div>
        <div className="text-xs text-slate-500">{file ? `${(file.size / 1024).toFixed(0)} KB` : "or click to choose"}</div>
        <input ref={input} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
      </div>
      {wb && (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {wb.sheets.length > 1 && (
            <div><label className="label">Sheet</label>
              <select className="input" value={sheetIdx} onChange={(e) => setSheetIdx(Number(e.target.value))}>{wb.sheets.map((s, i) => <option key={i} value={i}>{s.name} ({s.data.length} rows)</option>)}</select>
            </div>
          )}
          <div><label className="label">Your total gross pay (optional)</label><input className="input" inputMode="decimal" placeholder="e.g. 75748.48" value={stated} onChange={(e) => setStated(e.target.value)} /><p className="mt-1 text-xs text-slate-500">We reconcile the lines to this.</p></div>
        </div>
      )}
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      {wb && <button className="btn-primary mt-4" disabled={busy} onClick={submit}>{busy ? "Checking…" : "Run test payroll"}</button>}
    </div>
  );
}
