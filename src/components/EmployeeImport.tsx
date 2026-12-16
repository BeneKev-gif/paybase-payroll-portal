"use client";

import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { readWorkbook, type ParsedWorkbook, type Cell } from "./sheet";
import { guessHeaderRow, normHeader } from "@/lib/engine";
import { parseSageEmployeeDetails, type SageEmployeeRecord } from "@/lib/engine/sageReports";

const FIELDS = [
  { key: "employeeRef", label: "Employee reference", syn: ["employeereference", "reference", "employeeref", "payrollreference"] },
  { key: "forename", label: "Forename", syn: ["forename", "firstname", "forenames"] },
  { key: "surname", label: "Surname", syn: ["surname", "lastname"] },
  { key: "dateOfBirth", label: "Date of birth", syn: ["dateofbirth", "dob"] },
  { key: "niNumber", label: "NI number", syn: ["ninumber", "nino", "nationalinsurancenumber"] },
  { key: "sortCode", label: "Sort code", syn: ["sortcode", "banksortcode"] },
  { key: "accountNumber", label: "Account number", syn: ["bankaccnmbr", "accountnumber", "bankaccountnumber", "accnmbr"] },
  { key: "startDate", label: "Start date", syn: ["workstartdate", "startdate", "datejoinedcompany"] },
  { key: "leaveDate", label: "Leaving date", syn: ["leavedate", "dateleft", "leavingdate"] },
  { key: "holidayBalanceHours", label: "Holiday balance (hours)", syn: ["holidaybalance", "holidaybalancehours", "holidayremaining"] },
] as const;

const isoDate = (v: Cell): string | null => {
  if (v === null || v === "") return null;
  if (typeof v === "number") return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10); // Excel serial
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

/** Imports the onboarding template (or any employee list). Two-row headings like the MIT template are combined. */
export function EmployeeImport({ clientId, onDone, onCancel }: { clientId: string; onDone: () => void; onCancel?: () => void }) {
  const [wb, setWb] = useState<ParsedWorkbook | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [map, setMap] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState("");
  const [sage, setSage] = useState<SageEmployeeRecord[] | null>(null);
  const data = wb?.sheets[sheetIdx]?.data ?? [];
  const headerRow = useMemo(() => (data.length ? guessHeaderRow(data) : 0), [data]);
  const headers = useMemo(() => (data[headerRow] ?? []).map((c, i) => [data[headerRow - 1]?.[i], c].filter((x) => x !== null && x !== undefined && String(x).trim()).join(" ").trim()), [data, headerRow]);

  const autoMap = (hs: string[]) => {
    const m: Record<string, number> = {};
    for (const f of FIELDS) {
      const idx = hs.findIndex((h) => (f.syn as readonly string[]).includes(normHeader(h)) || (f.syn as readonly string[]).some((s) => normHeader(h).endsWith(s)));
      if (idx >= 0) m[f.key] = idx;
    }
    return m;
  };
  const rows = data.slice(headerRow + 1).filter((r) => map.employeeRef !== undefined && r[map.employeeRef] !== null && String(r[map.employeeRef] ?? "").trim() !== "" && String(r[map.employeeRef]) !== "0");
  const records = rows.map((r) => {
    const g = (k: string) => (map[k] === undefined ? null : r[map[k]]);
    const has = (k: string) => map[k] !== undefined;
    return {
      employeeRef: String(g("employeeRef")).trim(), forename: String(g("forename") ?? "").trim(), surname: String(g("surname") ?? "").trim(),
      ...(has("dateOfBirth") && { dateOfBirth: isoDate(g("dateOfBirth")) }),
      ...(has("niNumber") && { niNumber: g("niNumber") ? String(g("niNumber")) : null }),
      ...(has("sortCode") && { sortCode: g("sortCode") ? String(g("sortCode")).replace(/\D/g, "").padStart(6, "0") : null }),
      ...(has("accountNumber") && { accountNumber: g("accountNumber") ? String(g("accountNumber")).replace(/\D/g, "").padStart(8, "0") : null }),
      ...(has("startDate") && { startDate: isoDate(g("startDate")) }),
      ...(has("leaveDate") && { leaveDate: isoDate(g("leaveDate")) }),
      ...(has("holidayBalanceHours") && { holidayBalanceHours: g("holidayBalanceHours") !== null && g("holidayBalanceHours") !== "" ? Number(g("holidayBalanceHours")) : null }),
    };
  }).filter((r) => r.forename && r.surname);

  return (
    <div className="card space-y-4 p-6">
      <div className="flex items-center justify-between"><h3 className="font-semibold">Import employees</h3>{onCancel && <button className="text-slate-400" onClick={onCancel}>✕</button>}</div>
      <p className="text-sm text-slate-600">Upload the client's onboarding template, or Sage's <em>Employee Details - Personal</em> report to bring in dates of birth, NI numbers and start dates.</p>
      <input type="file" accept=".xlsx,.csv" className="text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; const w = await readWorkbook(f);
        try { const recs = parseSageEmployeeDetails(w.sheets[0].data); if (recs.length) { setSage(recs); setWb(null); return; } } catch { /* not the Sage report */ }
        setSage(null); const idx = Math.max(0, w.sheets.findIndex((s) => /data entry/i.test(s.name))); setWb(w); setSheetIdx(idx); const d = w.sheets[idx].data; const hr = guessHeaderRow(d); setMap(autoMap((d[hr] ?? []).map((c, i) => [d[hr - 1]?.[i], c].filter((x) => x !== null && x !== undefined && String(x).trim()).join(" ")))); }} />
      {sage && (
        <div className="space-y-3">
          <div className="rounded-lg bg-brand-50 px-4 py-3 text-sm">Sage Employee Details report: <strong>{sage.length}</strong> employees. {sage.filter((r) => r.dateOfBirth).length} with date of birth, {sage.filter((r) => r.niNumber).length} with NI number. Only date of birth, NI number and start date are updated. Bank details and holiday balances are left as they are. Addresses and emails in the report are not stored.</div>
          <div className="flex gap-2"><button className="btn-primary" onClick={async () => { const r = await api(`/clients/${clientId}/employees/import-sage`, { json: sage }); setMsg(`${r.created} added, ${r.updated} updated`); setTimeout(onDone, 1200); }}>Update {sage.length} employees from Sage</button>{msg && <span className="self-center text-sm text-emerald-600">{msg}</span>}</div>
        </div>
      )}
      {wb && (
        <>
          {wb.sheets.length > 1 && <select className="input max-w-xs" value={sheetIdx} onChange={(e) => { const i = Number(e.target.value); setSheetIdx(i); const d = wb.sheets[i].data; const hr = guessHeaderRow(d); setMap(autoMap((d[hr] ?? []).map(String))); }}>{wb.sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select>}
          <div className="grid gap-3 md:grid-cols-3">
            {FIELDS.map((f) => (
              <div key={f.key}><label className="label">{f.label}</label>
                <select className="input" value={map[f.key] ?? ""} onChange={(e) => setMap({ ...map, [f.key]: e.target.value === "" ? (undefined as never) : Number(e.target.value) })}>
                  <option value="">Not in file</option>{headers.map((h, i) => h && <option key={i} value={i}>{h}</option>)}
                </select></div>
            ))}
          </div>
          <p className="text-sm text-slate-600">{records.length} employees ready to import. Leading zeros are restored on sort codes and account numbers. Bank details imported here are recorded as verified by you.</p>
          <div className="flex gap-2"><button className="btn-primary" disabled={!records.length} onClick={async () => { const r = await api(`/clients/${clientId}/employees/import`, { json: records }); setMsg(`${r.created} added, ${r.updated} updated`); setTimeout(onDone, 1200); }}>Import {records.length} employees</button>{msg && <span className="self-center text-sm text-emerald-600">{msg}</span>}</div>
        </>
      )}
    </div>
  );
}
