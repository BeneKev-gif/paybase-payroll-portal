"use client";

import { useEffect, useMemo, useState } from "react";
import { api, gbp } from "@/lib/api";
import { Modal } from "./ui";
import { readWorkbook, type ParsedWorkbook } from "./sheet";
import { applyMapping, guessHeaderRow, normHeader, suggestColumns } from "@/lib/engine/mapping";
import { INPUT_FIELDS } from "@/lib/engine/types";
import { totals as runTotals } from "@/lib/engine/checks";

/**
 * Staff: open the file the client sent, match its columns, and check it again from that same file.
 * The matched layout is saved for the client, so their next file in this layout just reads.
 */
export function RereadFile({ run, client, docs, onClose, onDone }: { run: any; client: any; docs: any[]; onClose: () => void; onDone: () => Promise<void> }) {
  const source = docs.find((x) => x.kind === "source" && x.storageKey === run.sourceFileKey) ?? docs.find((x) => x.kind === "source");
  const [file, setFile] = useState<File | null>(null);
  const [wb, setWb] = useState<ParsedWorkbook | null>(null);
  const [idx, setIdx] = useState(0);
  const [cols, setCols] = useState<Record<string, string>>(client.config.mapping.columns);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!source) { setErr("The client's file isn't stored with this payroll."); return; }
    (async () => {
      try {
        const res = await fetch(`/api/documents/${source.id}`);
        if (!res.ok) throw new Error();
        const f = new File([await res.blob()], run.sourceFileName ?? source.name.replace(/ \(version \d+\)$/, ""));
        const w = await readWorkbook(f);
        const mapping = client.config.mapping;
        const best = w.sheets.map((s, i) => ({ i, n: applyMapping(s.data as any, mapping).lines.length })).sort((a, b) => b.n - a.n)[0];
        const i = best?.i ?? 0;
        const d = w.sheets[i].data as any;
        const hs = (d[guessHeaderRow(d)] ?? []).map((x: unknown) => String(x ?? "").trim()) as string[];
        // Start from the saved layout, minus any column this file doesn't have; nothing readable means suggest afresh.
        if (!best?.n) setCols({ ...suggestColumns(hs) } as Record<string, string>);
        else {
          const have = new Set(hs.map(normHeader));
          const keep = Object.fromEntries(Object.entries(mapping.columns as Record<string, string>).filter(([, v]) => v && have.has(normHeader(v))));
          const hp = suggestColumns(hs).holidayPay; // a holiday pay amount column the saved layout predates
          if (hp && !keep.holidayPay && !Object.values(keep).includes(hp)) keep.holidayPay = hp;
          setCols(keep);
        }
        setFile(f); setWb(w); setIdx(i);
      } catch { setErr("We couldn't open the client's file."); }
    })();
  }, [source?.id]);

  const data = wb ? (wb.sheets[idx].data as any) : null;
  const headers = useMemo(() => (data ? (data[guessHeaderRow(data)] ?? []).map((x: unknown) => String(x ?? "").trim()).filter(Boolean) as string[] : []), [data]);
  const read = useMemo(() => {
    if (!data) return null;
    const lines = applyMapping(data, { ...client.config.mapping, columns: cols }).lines;
    return { lines, t: runTotals(lines), people: new Set(lines.map((l) => l.employeeRef)).size };
  }, [data, cols]);

  const go = async () => {
    if (!file || !wb || !read?.lines.length) return;
    setBusy(true); setErr("");
    try {
      await api(`/clients/${client.id}/hours-columns`, { json: { columns: Object.fromEntries(Object.entries(cols).filter(([, v]) => v)) } });
      const fd = new FormData();
      fd.append("file", file);
      fd.append("sheet", JSON.stringify(wb.sheets[idx].data));
      const res = await fetch(`/api/runs/${run.id}/upload`, { method: "POST", body: fd });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't check the file");
      await onDone(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Modal wide title="Match the columns in the client's file" onClose={onClose}>
      {!wb ? <p className="text-sm text-slate-600">{err || "Opening the file…"}</p> : read && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <span><b>{file?.name}</b>{source && <> · <a className="font-semibold text-brand-600 underline" href={`/api/documents/${source.id}`}>Download it</a></>}</span>
            {wb.sheets.length > 1 && <select className="input max-w-xs" value={idx} onChange={(e) => setIdx(Number(e.target.value))}>{wb.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {INPUT_FIELDS.filter((x) => x.key !== "total").map((x) => (
              <div key={x.key}><label className="label">{x.label}{x.required ? " (needed)" : ""}</label>
                <select className="input" value={cols[x.key] ?? ""} onChange={(e) => setCols({ ...cols, [x.key]: e.target.value })}>
                  <option value="">Not in this file</option>{headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select></div>
            ))}
          </div>
          <div className={`rounded-xl p-4 text-sm ${read.lines.length ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
            {read.lines.length ? `With these columns: ${read.people} people, ${read.lines.length} pay lines, gross ${gbp(read.t.gross)}.` : "No pay lines can be read yet. Choose at least the employee number and the hours or pay columns."}
          </div>
          <p className="text-xs text-slate-500">Checking again makes a new version of this payroll from the same file and saves this layout for {client.name}'s next file. If the new check finds anything the client needs to answer, it goes back to them.</p>
          {err && <p className="text-sm text-rose-600">{err}</p>}
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !read.lines.length} onClick={go}>{busy ? "Checking…" : "Save columns and check again"}</button></div>
        </div>
      )}
    </Modal>
  );
}
