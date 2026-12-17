"use client";

import { useEffect, useMemo, useState } from "react";
import { api, gbp } from "@/lib/api";
import { readWorkbook, type ParsedWorkbook } from "./sheet";
import { layoutFit } from "@/lib/engine/onboarding";
import { readAdjustmentWorkbook } from "@/lib/engine/adjustments";
import { INPUT_FIELDS, PAY_ELEMENTS, isHolidayPayType, applyMapping, buildSageLines, guessHeaderRow, suggestColumns, normHeader, sageTotal, type ClientConfig, type InputField, type PayElement } from "@/lib/engine";

export type MappingPart = "layout" | "codes" | "rules";

/**
 * Matching a client's file, their Sage codes and their rules. The full screen shows all three; the setup page shows
 * one part inside each step (`parts`), so staff never leave the step they're on.
 */
export function MappingEditor({ client, onSaved, parts = ["layout", "codes", "rules"], saveLabel, tickLabel, onTick }: { client: { id: string; config: ClientConfig }; onSaved: () => void; parts?: MappingPart[]; saveLabel?: string;
  /** Setup page: a confirm button that saves first, so a tick never loses unsaved edits. */
  tickLabel?: string; onTick?: () => Promise<unknown> }) {
  const show = (p: MappingPart) => parts.includes(p);
  const [cfg, setCfg] = useState<ClientConfig>(structuredClone(client.config));
  const [wb, setWb] = useState<ParsedWorkbook | null>(null);
  const [saved, setSaved] = useState(false);
  const sheet = wb?.sheets[0]?.data ?? null;
  const headers = useMemo(() => {
    if (!sheet) return Object.values(cfg.mapping.columns).filter(Boolean) as string[];
    const r = guessHeaderRow(sheet);
    return sheet[r].filter((c) => typeof c === "string" && c.trim()).map(String);
  }, [sheet]);
  // Does this sample look like a layout another client already has? Offer it instead of matching from scratch.
  const [layouts, setLayouts] = useState<{ id: string; name: string; since: string; mapping: ClientConfig["mapping"] }[]>([]);
  useEffect(() => { api("/clients/layouts").then((r: any[]) => setLayouts(r.filter((c) => c.id !== client.id))).catch(() => {}); }, [client.id]);
  const lookalike = useMemo(() => {
    if (!sheet || !layouts.length) return null;
    const best = layouts.map((c) => ({ c, fit: layoutFit(headers, c.mapping) })).filter((x) => x.fit.of >= 3).sort((a, b) => b.fit.score - a.fit.score || String(a.c.since).localeCompare(String(b.c.since)))[0]; // a tie goes to the longest-standing client, usually the original
    return best && best.fit.score >= 0.8 ? best : null;
  }, [sheet, layouts, headers]);
  const [usedLookalike, setUsedLookalike] = useState("");
  const preview = useMemo(() => (sheet ? applyMapping(sheet, cfg.mapping) : null), [sheet, cfg]);
  const sage = preview ? buildSageLines(preview.lines, cfg) : [];
  const sites = Object.keys(cfg.paymentRefs);
  const setCol = (f: InputField, v: string) => setCfg({ ...cfg, mapping: { ...cfg.mapping, columns: { ...cfg.mapping.columns, [f]: v || undefined } } });
  const setRef = (site: string, el: PayElement, v: string) => setCfg({ ...cfg, paymentRefs: { ...cfg.paymentRefs, [site]: { ...cfg.paymentRefs[site], [el]: v ? Number(v) : undefined } } });
  const payTypes = !!cfg.mapping.columns.payType;
  const toggleHoliday = (t: string, on: boolean) => {
    const all = [...sites, ...unmappedSites];
    const current = cfg.mapping.holidayPayTypes ?? all.filter((x) => isHolidayPayType(x, cfg.mapping));
    setCfg({ ...cfg, mapping: { ...cfg.mapping, holidayPayTypes: on ? [...new Set([...current, t])] : current.filter((x) => x !== t) } });
  };
  const adj = cfg.adjustments ?? { paymentCodes: {}, deductionCodes: {} };
  const [adjNote, setAdjNote] = useState("");
  // Rebuilt in the same order, so renaming a row keeps it (and the cursor) where it is.
  const setAdj = (kind: "paymentCodes" | "deductionCodes", label: string, code: string, rename?: string) => {
    const entries = Object.entries(adj[kind]);
    const i = entries.findIndex(([k]) => k === label);
    const row: [string, number] = [rename ?? label, code ? Number(code) : 0];
    if (i >= 0) entries[i] = row; else entries.push(row);
    setCfg({ ...cfg, adjustments: { ...adj, [kind]: Object.fromEntries(entries) } });
  };
  // Columns in the sample nobody matched: saved as "not used", so any other new column later stops the payroll.
  const mappedNames = new Set(Object.values(cfg.mapping.columns).filter(Boolean).map((h) => normHeader(h!)));
  const notUsed = sheet ? headers.filter((h) => !mappedNames.has(normHeader(h))) : null;
  const template = !!cfg.mapping.siteFromColumn && cfg.onboarding?.lane === "template";
  const unmappedSites = preview ? [...new Set(preview.lines.map((l) => l.site))].filter((s) => !sites.includes(s)) : [];

  const save = async () => {
    await api(`/clients/${client.id}/config`, { method: "PUT", json: {
      ...cfg,
      // Every site or pay type seen in the sample gets a row for its Sage codes, even before the codes are known.
      paymentRefs: { ...Object.fromEntries([...(cfg.mapping.columns.payType ? [] : [cfg.mapping.defaultSite, ...cfg.mapping.siteRules.map((r) => r.site)]), ...unmappedSites].filter(Boolean).map((x) => [x, {}])), ...cfg.paymentRefs },
      ...(notUsed ? { mapping: { ...cfg.mapping, ignoredColumns: notUsed } } : {}),
    } });
    setSaved(true); onSaved(); setTimeout(() => setSaved(false), 2500);
  };

  return (
    <div className={show("layout") ? "grid gap-6 lg:grid-cols-5" : ""}>
      <div className={show("layout") ? "space-y-6 lg:col-span-3" : "space-y-4"}>
        {show("layout") && <>
        {template && <div className="card border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">This client uses our standard template, so its columns are fixed and steps 1 to 3 need nothing. Only the Sage codes (step 4) and rules (step 5) are set per client.</div>}
        <div className="card p-6">
          <h3 className="font-semibold">{parts.length === 3 && "1. "}Load a sample of this client's report</h3>
          <p className="mb-3 text-sm text-slate-500">The file stays in your browser. It is only used to read the column headings and preview the result.</p>
          <input type="file" accept=".xlsx,.csv" className="text-sm" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const w = await readWorkbook(f); setWb(w); const r = guessHeaderRow(w.sheets[0].data); const sug = suggestColumns(w.sheets[0].data[r].map((c) => String(c ?? ""))); setCfg((c) => ({ ...c, mapping: { ...c.mapping, columns: Object.keys(c.mapping.columns).length ? c.mapping.columns : sug } })); } }} />
        </div>

        {lookalike && !usedLookalike && (
          <div className="card flex flex-wrap items-center justify-between gap-3 border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
            <span>This file looks like <b>{lookalike.c.name}</b>'s layout: {lookalike.fit.found} of their {lookalike.fit.of} columns are here. Using theirs also brings their site or pay type rules.</span>
            <button className="btn-ghost bg-white" onClick={() => { setCfg({ ...cfg, mapping: structuredClone(lookalike.c.mapping) }); setUsedLookalike(lookalike.c.id); }}>Use {lookalike.c.name}'s layout</button>
          </div>
        )}
        {usedLookalike && <p className="text-sm text-slate-600">Using a copy of {layouts.find((c) => c.id === usedLookalike)?.name}'s layout. Check the matching below, then save. Sage codes are not copied.</p>}
        <div className="card p-6">
          <h3 className="mb-3 font-semibold">{parts.length === 3 && "2. "}Match their columns to ours</h3>
          <div className="grid gap-3 md:grid-cols-2">
            {INPUT_FIELDS.map((f) => {
              const v = cfg.mapping.columns[f.key] ?? "";
              const found = !sheet || !v || headers.some((h) => normHeader(h) === normHeader(v));
              return (
                <div key={f.key}>
                  <label className="label">{f.label}{f.required && " *"}</label>
                  <select className={`input ${!found ? "ring-rose-400" : ""}`} value={v} onChange={(e) => setCol(f.key, e.target.value)}>
                    <option value="">Not in this report</option>
                    {[...new Set([...headers, ...(v ? [v] : [])])].map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                  {!found && <p className="mt-1 text-xs text-rose-600">Not found in the sample file</p>}
                </div>
              );
            })}
          </div>
          {notUsed && (
            <div className="mt-4 rounded-xl bg-slate-50 p-3 text-sm">
              <div className="font-semibold">{notUsed.length ? `Not used: ${notUsed.length} column${notUsed.length === 1 ? "" : "s"}` : "Every column is matched"}</div>
              {notUsed.length > 0 && <p className="mt-1 text-slate-600">{notUsed.join(", ")}</p>}
              <p className="mt-1 text-xs text-slate-500">Saved with the layout. If any of these holds pay, match it above. Any other column with figures that turns up later stops the payroll for someone to look at, instead of that pay being left out.</p>
            </div>
          )}
          {!sheet && cfg.mapping.ignoredColumns && cfg.mapping.ignoredColumns.length > 0 && <p className="mt-3 text-xs text-slate-500">Set aside as not used: {cfg.mapping.ignoredColumns.join(", ")}</p>}
        </div>

        <div className="card p-6">
          <h3 className="font-semibold">{parts.length === 3 && "3. "}Sites and roles</h3>
          {cfg.mapping.columns.payType ? (
            <p className="mb-3 text-sm text-slate-500">This client has a pay type column ("{cfg.mapping.columns.payType}"), so each pay type gets its own row in step 4 and the rules below are not used. Pay types that mention holiday are paid as holiday hours: put their Sage code in the Holiday hours column. Pay types can share a code; they become one Sage line.</p>
          ) : (
          <p className="mb-3 text-sm text-slate-500">Rows are given a site by looking for text in the Site column (or Comments when there is no Site column). Ask the client for a proper Site column where you can: free text breaks easily.</p>
          )}
          <div className="space-y-2">
            {cfg.mapping.siteRules.map((r, i) => (
              <div key={i} className="flex items-center gap-2 text-sm">
                <span className="w-24 text-slate-500">If it contains</span>
                <input className="input" value={r.contains} onChange={(e) => { const s = [...cfg.mapping.siteRules]; s[i] = { ...r, contains: e.target.value }; setCfg({ ...cfg, mapping: { ...cfg.mapping, siteRules: s } }); }} />
                <span className="text-slate-500">→</span>
                <input className="input" value={r.site} onChange={(e) => { const s = [...cfg.mapping.siteRules]; s[i] = { ...r, site: e.target.value }; setCfg({ ...cfg, mapping: { ...cfg.mapping, siteRules: s } }); }} />
                <button className="text-slate-400 hover:text-rose-600" onClick={() => setCfg({ ...cfg, mapping: { ...cfg.mapping, siteRules: cfg.mapping.siteRules.filter((_, k) => k !== i) } })}>✕</button>
              </div>
            ))}
            <div className="flex items-center gap-2 text-sm"><span className="w-24 text-slate-500">Otherwise</span><input className="input max-w-xs" value={cfg.mapping.defaultSite} onChange={(e) => setCfg({ ...cfg, mapping: { ...cfg.mapping, defaultSite: e.target.value } })} /></div>
            <button className="text-sm font-semibold text-brand-600" onClick={() => setCfg({ ...cfg, mapping: { ...cfg.mapping, siteRules: [...cfg.mapping.siteRules, { contains: "", site: "" }] } })}>+ Add rule</button>
          </div>
        </div>

        </>}
        {show("codes") && <>
        <div className="card overflow-x-auto p-6">
          <h3 className="mb-3 font-semibold">{parts.length === 3 && "4. "}Sage payment references</h3>
          <table className="w-full text-sm">
            <thead><tr><th className="th">{payTypes ? "Pay type" : "Site"}</th>{payTypes && <th className="th">Holiday?</th>}{PAY_ELEMENTS.map((e) => <th key={e.key} className="th">{e.label}</th>)}<th></th></tr></thead>
            <tbody>
              {[...sites, ...unmappedSites].map((s) => (
                <tr key={s} className={unmappedSites.includes(s) ? "bg-rose-50" : ""}>
                  <td className="td font-medium">{s}</td>
                  {payTypes && <td className="td text-center"><input type="checkbox" title="Pay these hours as holiday" checked={isHolidayPayType(s, cfg.mapping)} onChange={(e) => toggleHoliday(s, e.target.checked)} /></td>}
                  {PAY_ELEMENTS.map((e) => <td key={e.key} className="px-1 py-1"><input className="input w-16 text-center" value={cfg.paymentRefs[s]?.[e.key] ?? ""} onChange={(ev) => setRef(s, e.key, ev.target.value.replace(/\D/g, ""))} /></td>)}
                  <td>{!unmappedSites.includes(s) && <button className="text-slate-400 hover:text-rose-600" onClick={() => { const p = { ...cfg.paymentRefs }; delete p[s]; setCfg({ ...cfg, paymentRefs: p }); }}>✕</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card p-6">
          <h3 className="font-semibold">{parts.length === 3 && "4b. "}Adjustment sheet codes</h3>
          <p className="mb-3 text-sm text-slate-500">For clients who send a separate sheet of salaries, expenses, deductions, leavers and changes. Each column heading on their sheet needs its Sage code. Sage numbers payments and deductions separately. Anything without a code is flagged on the payroll, so you can add it then.</p>
          <div className="mb-4 rounded-lg bg-slate-50 p-3 text-sm">
            <label className="font-semibold text-brand-700 underline cursor-pointer">Read the headings from one of their adjustment sheets
              <input type="file" accept=".xlsx,.xls" className="hidden" onChange={async (e) => {
                const f = e.target.files?.[0]; e.target.value = "";
                if (!f) return;
                try {
                  const w = await readWorkbook(f);
                  const r = readAdjustmentWorkbook(w.sheets.map((s) => ({ name: s.name, data: s.data })));
                  const next = { paymentCodes: { ...adj.paymentCodes }, deductionCodes: { ...adj.deductionCodes } };
                  let added = 0;
                  for (const l of r.lines) {
                    const x = l.extra!; const kind = x.kind === "deduction" ? "deductionCodes" : "paymentCodes";
                    if (!(x.label in next[kind])) { next[kind][x.label] = 0; added++; }
                  }
                  setCfg({ ...cfg, adjustments: next });
                  setAdjNote(added ? `${added} heading${added > 1 ? "s" : ""} added from ${f.name}. Enter each one's Sage code, then save.` : `Every heading in ${f.name} already has a row.`);
                } catch { setAdjNote(`${f.name} couldn't be read as an adjustment sheet.`); }
              }} />
            </label>
            <span className="text-slate-500"> Every payment and deduction heading on it gets a row below, so none is missed before the first payroll.</span>
            {adjNote && <p className="mt-1 text-slate-700">{adjNote}</p>}
          </div>
          <div className="grid gap-6 md:grid-cols-2">
            {(["paymentCodes", "deductionCodes"] as const).map((kind) => (
              <div key={kind}>
                <div className="label">{kind === "paymentCodes" ? "Payments (Sage payment code)" : "Deductions (Sage deduction code)"}</div>
                <div className="space-y-1.5">
                  {Object.entries(adj[kind]).map(([label, code], i) => (
                    <div key={i} className="flex items-center gap-2 text-sm">
                      <input className="input" value={label} onChange={(e) => setAdj(kind, label, String(code || ""), e.target.value)} />
                      <input className="input w-20 text-center" value={code || ""} onChange={(e) => setAdj(kind, label, e.target.value.replace(/\D/g, ""))} />
                      <button className="text-slate-400 hover:text-rose-600" onClick={() => { const m = { ...adj[kind] }; delete m[label]; setCfg({ ...cfg, adjustments: { ...adj, [kind]: m } }); }}>✕</button>
                    </div>
                  ))}
                  <button className="text-sm font-semibold text-brand-600" onClick={() => setAdj(kind, `\u0000${Date.now()}`, "", "")}>+ Add</button>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 max-w-md"><label className="label">Number used in the Sage import file</label>
            <select className="input" value={cfg.sageEmployeeRef ?? "employeeNumber"} onChange={(e) => setCfg({ ...cfg, sageEmployeeRef: e.target.value as ClientConfig["sageEmployeeRef"] })}>
              <option value="employeeNumber">The employee number in the client's files</option>
              <option value="sageReference">Sage's own employee reference (load the Sage employee report on People)</option>
            </select></div>
        </div>

        </>}
        {show("rules") && <>
        <div className="card grid gap-4 p-6 md:grid-cols-2">
          <h3 className="font-semibold md:col-span-2">{parts.length === 3 && "5. "}Rules</h3>
          <div><label className="label">Pay frequency</label>
            <select className="input" value={cfg.payFrequency} onChange={(e) => setCfg({ ...cfg, payFrequency: e.target.value as ClientConfig["payFrequency"] })}>{["weekly", "fortnightly", "four-weekly", "monthly"].map((f) => <option key={f}>{f}</option>)}</select></div>
          <div><label className="label">Flag employees working more than (hours per period)</label><input className="input" value={cfg.maxHoursPerPeriod} onChange={(e) => setCfg({ ...cfg, maxHoursPerPeriod: Number(e.target.value) || 0 })} /></div>
          <div className="md:col-span-2"><label className="label">Holiday pay rule</label>
            <select className="input" value={cfg.holidayRule.type} onChange={(e) => {
              const t = e.target.value;
              setCfg({ ...cfg, holidayRule: t === "accrual" ? { type: "accrual", percent: 12.07, rate: "atLeastBasicRate" } : t === "averageIncludingRegularPay" ? { type: "averageIncludingRegularPay", includeTronc: false } : t === "rolledUp" ? { type: "rolledUp", percent: 12.07 } : { type: t as "notChecked" | "atLeastBasicRate" } });
            }}>
              <option value="notChecked">Not checked</option>
              <option value="atLeastBasicRate">Holiday rate at least the basic rate</option>
              <option value="averageIncludingRegularPay">Holiday rate at least average pay (indicator)</option>
              <option value="accrual">Accrues at a % of hours worked (irregular hours)</option>
              <option value="rolledUp">Rolled-up holiday pay</option>
            </select></div>
          {cfg.holidayRule.type === "accrual" && (() => { const h = cfg.holidayRule; return (
            <>
              <div><label className="label">Accrual %</label><input className="input" value={h.percent} onChange={(e) => setCfg({ ...cfg, holidayRule: { ...h, percent: Number(e.target.value) } })} /></div>
              <div><label className="label">Holiday rate check</label><select className="input" value={h.rate} onChange={(e) => setCfg({ ...cfg, holidayRule: { ...h, rate: e.target.value as "atLeastBasicRate" } })}><option value="atLeastBasicRate">At least basic rate</option><option value="averageIncludingRegularPay">At least average pay</option></select></div>
              {h.rate === "averageIncludingRegularPay" && <label className="flex items-center gap-2 text-sm md:col-span-2"><input type="checkbox" checked={!!h.includeTronc} onChange={(e) => setCfg({ ...cfg, holidayRule: { ...h, includeTronc: e.target.checked } })} />Include tronc and tips in average pay</label>}
            </>); })()}
          <label className="flex items-center gap-2 text-sm md:col-span-2"><input type="checkbox" checked={!!cfg.sageRateWithPoundSign} onChange={(e) => setCfg({ ...cfg, sageRateWithPoundSign: e.target.checked })} />Put a £ sign in the Sage Rate column (only if your Sage import needs it)</label>
        </div>

        </>}
        <div className="flex items-center gap-3">
          <button className={onTick ? "btn-ghost" : "btn-primary"} onClick={() => save()}>{saveLabel ?? "Save mapping and rules"}</button>
          {onTick && <button className="btn-go" onClick={async () => { await save(); await onTick(); }}>{tickLabel}</button>}
          {saved && <span className="text-sm text-emerald-600">Saved. Every change is recorded in the audit trail.</span>}
        </div>
      </div>

      {show("layout") && <div className="lg:col-span-2">
        <div className="card sticky top-24 p-6">
          <h3 className="font-semibold">Preview</h3>
          {!preview ? <p className="mt-2 text-sm text-slate-500">Load a sample report to preview the mapped data and the Sage import.</p> : (
            <div className="mt-3 space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-slate-50 p-3"><div className="label">Rows read</div><div className="text-lg font-semibold">{preview.lines.length}</div></div>
                <div className="rounded-xl bg-slate-50 p-3"><div className="label">Sage lines</div><div className="text-lg font-semibold">{sage.length}</div></div>
                <div className="col-span-2 rounded-xl bg-slate-50 p-3"><div className="label">Sage import total</div><div className="text-lg font-semibold">{gbp(sageTotal(sage))}</div></div>
              </div>
              {preview.issues.map((i, k) => <div key={k} className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{i.title}</div>)}
              {unmappedSites.length > 0 && <div className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">Add payment references for: {unmappedSites.join(", ")}</div>}
              <div className="max-h-80 overflow-y-auto rounded-xl ring-1 ring-slate-200">
                <table className="w-full text-xs tabular-nums"><thead className="sticky top-0 bg-slate-50"><tr><th className="th">Emp</th><th className="th">Ref</th><th className="th">Hours</th><th className="th">Rate</th></tr></thead>
                  <tbody>{sage.slice(0, 200).map((s, k) => <tr key={k} className="border-t border-slate-100"><td className="px-3 py-1">{s.employeeRef}</td><td className="px-3 py-1">{s.paymentRef}</td><td className="px-3 py-1">{s.hours.toFixed(2)}</td><td className="px-3 py-1">{s.rate.toFixed(2)}</td></tr>)}</tbody></table>
              </div>
            </div>
          )}
        </div>
      </div>}
    </div>
  );
}
