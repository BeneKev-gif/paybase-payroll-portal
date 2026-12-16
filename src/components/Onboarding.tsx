"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { api, date, gbp } from "@/lib/api";
import { Modal, ReasonModal } from "@/components/ui";
import { Dropzone, Tick } from "@/components/journey";
import { ReconciliationTable } from "@/components/runParts";
import { readWorkbook } from "@/components/sheet";
import { downloadTemplate } from "@/components/template";
import { MappingEditor } from "@/components/MappingEditor";
import { EmployeeImport } from "@/components/EmployeeImport";
import { LANES, applyMapping, readAdjustmentWorkbook, type ClientConfig, type Lane, type SetupStep } from "@/lib/engine";
import { ReportFormatError, mergePaymentSummaryPart2, parsePaymentSummaryPart1 } from "@/lib/engine/sageReports";

interface Setup {
  payrolls?: { id: string; name: string; payrollName: string | null }[];
  onboarding: NonNullable<ClientConfig["onboarding"]>;
  steps: SetupStep[];
  ready: boolean;
  facts: { employees: number; clientLogins: number; payRuns: number };
  proofRun: any;
  logins: { name: string; email: string }[];
}

/**
 * Staff page for a new client: pick how they'll send payroll (our template, their layout, or custom work),
 * then work down the steps to go live. The portal ticks what it can see for itself; people tick the rest.
 */
export function Onboarding({ client, onChanged }: { client: { id: string; name: string; config: ClientConfig }; onChanged: () => void }) {
  const [s, setS] = useState<Setup | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [skip, setSkip] = useState<SetupStep | null>(null);
  const [explain, setExplain] = useState(false);
  const [made, setMade] = useState<MadeLogin | null>(null);
  const load = () => api<Setup>(`/clients/${client.id}/onboarding`).then(setS);
  useEffect(() => { load(); }, [client.id]);
  const act = async (body: Record<string, unknown>) => {
    setErr("");
    try { const r = await api(`/clients/${client.id}/onboarding`, { json: body }); await load(); onChanged(); return r; }
    catch (e) { setErr((e as Error).message); throw e; }
  };
  if (!s) return null;
  if (!s.onboarding) return <p className="text-sm text-slate-500">{client.name} was set up before this page existed, so there's nothing to do here.</p>;
  const ob = s.onboarding;
  const lane = LANES.find((l) => l.key === ob.lane)!;
  const done = s.steps.filter((x) => x.state === "done" || x.state === "skipped").length;
  const current = s.steps.find((x) => x.state === "todo")?.key ?? null;
  const shown = open ?? current;
  const refresh = () => { load(); onChanged(); };
  const base = `/clients/${client.id}`;

  if (ob.liveAt) return <Live client={client} ob={ob} steps={s.steps} />;

  const body = (st: SetupStep): ReactNode => {
    switch (st.key) {
      case "custom-fee": return <CustomFee ob={ob} act={act} />;
      case "custom-build": return (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">Send this to your developer. The client can't go live until the portal can read their files.</p>
          <div className="rounded-lg bg-slate-50 p-3 text-sm whitespace-pre-wrap">{ob.custom?.description || "Nothing written down yet: add it in the step above."}</div>
          {st.state === "todo" && <button className="btn-primary" onClick={() => act({ action: "tick", step: st.key, note: "New code is live" })}>The new code is live</button>}
        </div>);
      case "layout": return (
        <div className="space-y-4 text-sm text-slate-600">
          <CopyLayout clientId={client.id} onCopy={(id) => act({ action: "copy-layout", fromClientId: id })} />
          <p>Or load one of {client.name}'s real payroll files below and say which column is which. Columns you leave unmatched are saved as not used. After that, if a new column with figures in it ever turns up, the payroll stops for someone to look at it instead of leaving that pay out.</p>
          <MappingEditor key={`${client.config.onboarding?.layoutFrom ?? ""}`} client={client} parts={["layout"]} saveLabel="Save the matching" onSaved={refresh} />
          <p className="text-xs">Can't make it fit? It belongs in the custom lane: change the lane at the top.</p>
        </div>);
      case "sage-codes": return (
        <div className="space-y-4 text-sm">
          {ob.lane === "template" && <p className="text-slate-600">Template clients start with our standard numbers. Pay that has no number yet (overtime, bonus, SSP, holiday pay as an amount) stops the payroll if it turns up, so add any this client uses.</p>}
          <MappingEditor client={client} parts={["codes"]} saveLabel="Save codes" onSaved={refresh} />
          {st.state !== "done" && <button className="btn-go" onClick={() => act({ action: "tick", step: st.key })}>These match the client's Sage company</button>}
        </div>);
      case "rules": return (
        <div className="space-y-4 text-sm">
          <MappingEditor client={client} parts={["rules"]} saveLabel="Save rules" onSaved={refresh} />
          {st.state !== "done" && <button className="btn-go" onClick={() => act({ action: "tick", step: st.key })}>These are right</button>}
        </div>);
      case "employees": return (
        <div className="space-y-3 text-sm text-slate-600">
          <p>Load everyone once, from Sage's Employee Details report or the client's own list. After that, each payroll only brings in genuine new starters.</p>
          <EmployeeImport clientId={client.id} onDone={refresh} />
        </div>);
      case "proof": return <Proof client={client} s={s} step={st} act={act} onExplain={() => setExplain(true)} reload={load} />;
      case "login": return <Invite ob={ob} logins={s.logins} act={act} onMade={setMade} />;
      case "first-run": return <FirstRun clientId={client.id} frequency={client.config.payFrequency} onDone={refresh} />;
    }
  };

  return (
    <div className="space-y-6">
      <div className="card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="eyebrow">Setting up · {done} of {s.steps.length} steps done</div>
            <h2 className="mt-1 text-xl font-bold">{lane.name}</h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">{lane.setup}</p>
            <Payrolls client={client} payrolls={s.payrolls ?? []} />
          </div>
          {ob.lane === "template" && <button className="btn-ghost" onClick={async () => downloadTemplate(client.name, await api(`/clients/${client.id}/employees`))}>Download their template</button>}
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${(done / Math.max(1, s.steps.length)) * 100}%` }} /></div>
        <LanePicker lane={ob.lane} onPick={(l) => act({ action: "lane", lane: l })} />
      </div>

      {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}

      <ol className="space-y-3">
        {s.steps.map((st, i) => {
          const isOpen = shown === st.key;
          return (
            <li key={st.key} className={`card overflow-hidden ${isOpen ? "ring-2 ring-brand-200" : ""}`}>
              <button className="flex w-full items-start gap-4 p-5 text-left" onClick={() => setOpen(isOpen ? "" : st.key)}>
                <StepDot state={st.state} n={i + 1} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{st.title}</span>{st.state === "waiting" && <span className="pill bg-slate-100 text-slate-600">Waiting on the step before</span>}</div>
                  <div className={`mt-0.5 text-sm ${st.state === "done" ? "text-emerald-700" : st.state === "skipped" ? "text-amber-700" : "text-slate-500"}`}>{st.status}</div>
                </div>
                <span className="text-sm text-slate-400">{isOpen ? "Hide" : "Open"}</span>
              </button>
              {isOpen && (
                <div className="border-t border-slate-100 bg-slate-50/50 px-5 py-4 pl-[4.25rem]">
                  <p className="mb-3 text-sm text-slate-500">{st.why}</p>
                  {body(st)}
                  <div className="mt-3 flex flex-wrap gap-4 text-xs">
                    {st.skippable && st.state === "todo" && <button className="font-semibold text-slate-500 underline" onClick={() => setSkip(st)}>Skip this step, with a reason</button>}
                    {(st.manual || st.state === "skipped") && (st.state === "done" || st.state === "skipped") && <button className="font-semibold text-slate-500 underline" onClick={() => act({ action: "untick", step: st.key })}>Undo</button>}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <div className={`card flex flex-wrap items-center justify-between gap-4 p-6 ${s.ready ? "border-emerald-300 bg-emerald-50" : ""}`}>
        <div>
          <h3 className="font-semibold">{s.ready ? `${client.name} is ready to go live` : "Go live"}</h3>
          <p className="text-sm text-slate-600">{s.ready ? "Their payrolls then show on Today like everyone else's." : `${s.steps.length - done} step${s.steps.length - done === 1 ? "" : "s"} still to do.`}</p>
        </div>
        <button className="btn-go btn-lg" disabled={!s.ready} onClick={() => act({ action: "go-live" })}>Go live</button>
      </div>

      {made && <LoginMade made={made} lane={ob.lane} onClose={() => setMade(null)} />}
      {skip && <ReasonModal title={`Skip: ${skip.title.toLowerCase()}`} help={skip.key === "proof" ? "Only skip the proof run when there's no past payroll to compare with, for example a brand-new business. Say why. This goes in the audit trail." : "Say why this step isn't needed for this client. This goes in the audit trail."} cta="Skip step" onClose={() => setSkip(null)} onSubmit={async (note) => { await act({ action: "skip", step: skip.key, note }); }} />}
      {explain && <ReasonModal title="Explain the differences" help="Say why the portal and Sage differ for this past payroll, and why the setup is still right (for example: Sage added pension opt-out refunds the client's file doesn't show). This goes in the audit trail." cta="Accept the proof run" onClose={() => setExplain(false)} onSubmit={async (note) => { await act({ action: "tick", step: "proof", note }); }} />}
    </div>
  );
}

function FirstRun({ clientId, frequency, onDone }: { clientId: string; frequency: string; onDone: () => void }) {
  const [f, setF] = useState({ label: "", periodStart: "", periodEnd: "", payDate: "" });
  const [err, setErr] = useState("");
  return (
    <div className="space-y-3 text-sm text-slate-600">
      <p>The client sees it, and its deadline 48 hours before pay day, as soon as you open it.</p>
      <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><label className="label">Name</label><input className="input" placeholder={frequency === "monthly" ? "e.g. January 2027" : "e.g. Week 40 (4 to 10 Jan)"} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></div>
        <div><label className="label">Period start</label><input type="date" className="input" value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} /></div>
        <div><label className="label">Period end</label><input type="date" className="input" value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} /></div>
        <div><label className="label">Pay date</label><input type="date" className="input" value={f.payDate} onChange={(e) => setF({ ...f, payDate: e.target.value })} /></div>
      </div>
      {err && <p className="text-rose-600">{err}</p>}
      <button className="btn-primary" disabled={!f.label || !f.periodStart || !f.periodEnd || !f.payDate} onClick={async () => { setErr(""); try { await api(`/clients/${clientId}/runs`, { json: f }); onDone(); } catch (e) { setErr((e as Error).message); } }}>Open the first payroll</button>
    </div>
  );
}

/** One employer, several payrolls: each is set up on its own, and this links between them. */
function Payrolls({ client, payrolls }: { client: { id: string; name: string; config: ClientConfig }; payrolls: { id: string; name: string; payrollName: string | null }[] }) {
  const others = payrolls.filter((p) => p.id !== client.id);
  return (
    <p className="mt-2 text-sm text-slate-600">
      {others.length > 0 && <>{client.config.employer?.name}'s other payrolls: {others.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link className="font-semibold text-brand-700" href={`/clients/${p.id}`}>{p.payrollName ?? p.name}</Link></span>)}. </>}
      <Link className="font-semibold text-brand-700" href={`/clients?new=1&employerOf=${client.id}`}>Add another payroll for {client.config.employer?.name ?? client.name}</Link>
    </p>
  );
}

/** Same file as a client we already have: copy that client's layout (a copy, not a link). */
function CopyLayout({ clientId, onCopy }: { clientId: string; onCopy: (id: string) => Promise<unknown> }) {
  const [list, setList] = useState<{ id: string; name: string; payFrequency: string }[]>([]);
  const [from, setFrom] = useState("");
  const [done, setDone] = useState("");
  useEffect(() => { api("/clients/layouts").then((r: any[]) => setList(r.filter((c) => c.id !== clientId))).catch(() => {}); }, [clientId]);
  if (!list.length) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="font-semibold text-ink">Same file as a client we already have?</div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select className="input max-w-xs" value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">Choose the client…</option>
          {list.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.payFrequency})</option>)}
        </select>
        <button className="btn-ghost" disabled={!from} onClick={async () => { await onCopy(from); setDone(list.find((c) => c.id === from)?.name ?? ""); }}>Copy their layout</button>
      </div>
      <p className="mt-1 text-xs">{done ? `Copied from ${done}. Sage code numbers were left blank: enter this client's own.` : "Copies which column is which. A copy, not a link: changing one later never affects the other. Sage code numbers aren't copied."}</p>
    </div>
  );
}

function StepDot({ state, n }: { state: SetupStep["state"]; n: number }) {
  const c = state === "done" ? "bg-emerald-500 text-white" : state === "skipped" ? "bg-amber-400 text-white" : state === "waiting" ? "bg-slate-100 text-slate-400" : "bg-brand-600 text-white";
  return <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${c}`}>{state === "done" ? <Tick /> : state === "skipped" ? "–" : n}</span>;
}

function LanePicker({ lane, onPick }: { lane: Lane; onPick: (l: Lane) => void }) {
  const [asking, setAsking] = useState<Lane | null>(null);
  return (
    <div className="mt-5 grid gap-3 md:grid-cols-3">
      {LANES.map((l) => (
        <button key={l.key} disabled={l.key === lane} onClick={() => setAsking(l.key)}
          className={`rounded-xl border p-3 text-left text-sm transition ${l.key === lane ? "border-brand-500 bg-brand-50" : "border-slate-200 hover:border-brand-300"}`}>
          <div className="flex items-center justify-between font-semibold">{l.name}{l.key === "template" && <span className="pill bg-emerald-100 text-emerald-800">Push for this</span>}</div>
          <div className="mt-1 text-xs text-slate-500">{l.who}</div>
          {l.key === lane && <div className="mt-1 text-xs font-semibold text-brand-700">This client</div>}
        </button>
      ))}
      {asking && (
        <Modal title={`Move to: ${LANES.find((x) => x.key === asking)!.name.toLowerCase()}?`} onClose={() => setAsking(null)}>
          <p className="text-sm text-slate-600">{asking === "template" ? "The client's file layout is replaced by our standard template. Ticked steps stay ticked." : asking === "custom" ? "Adds two steps first: agree the setup fee, then the new code. Ticked steps stay ticked." : "You'll match the client's own file to our fields. Ticked steps stay ticked."}</p>
          <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => setAsking(null)}>Cancel</button><button className="btn-primary" onClick={() => { onPick(asking); setAsking(null); }}>Move</button></div>
        </Modal>
      )}
    </div>
  );
}

function CustomFee({ ob, act }: { ob: Setup["onboarding"]; act: (b: Record<string, unknown>) => Promise<unknown> }) {
  const [desc, setDesc] = useState(ob.custom?.description ?? "");
  const [fee, setFee] = useState(ob.custom?.fee ? String(ob.custom.fee) : "");
  const [saved, setSaved] = useState(false);
  const ticked = !!ob.ticks["custom-fee"];
  return (
    <div className="space-y-3">
      <div><label className="label">What needs building (for the developer)</label>
        <textarea className="input h-24" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Shift export with one row per shift, plus an 8-tab adjustments workbook (salaries, deductions, leavers)" /></div>
      <div className="max-w-[200px]"><label className="label">Setup fee (£)</label><input className="input" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value.replace(/[^\d.]/g, ""))} /></div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-ghost" onClick={async () => { await act({ action: "custom", description: desc, fee: fee ? Number(fee) : undefined }); setSaved(true); setTimeout(() => setSaved(false), 2000); }}>Save</button>
        {!ticked && <button className="btn-primary" disabled={!fee || !desc.trim()} onClick={async () => { await act({ action: "custom", description: desc, fee: Number(fee) }); await act({ action: "tick", step: "custom-fee", note: `£${Number(fee).toLocaleString("en-GB")} agreed` }); }}>Client has agreed the fee</button>}
        {saved && <span className="text-sm text-emerald-700">Saved</span>}
      </div>
    </div>
  );
}

export interface MadeLogin { name: string; email: string; password: string }

/** Shown once, right after a client login is made: the password can't be seen again. */
function LoginMade({ made, lane, onClose }: { made: MadeLogin; lane: Lane; onClose: () => void }) {
  const site = typeof window === "undefined" ? "" : window.location.origin;
  const note = `Hello ${made.name.split(" ")[0]},\n\nYour payroll portal is ready: ${site}\nSign in with ${made.email} and this one-off password: ${made.password}\n\n${lane === "template" ? "Each pay period, download your payroll spreadsheet from the portal (your people are already in it), fill in the hours and send it back through the portal." : "Each pay period, send your usual payroll file through the portal. It checks it straight away and tells you anything that's missing."}\n\nYour payroll team`;
  const [copied, setCopied] = useState(false);
  return (
    <Modal title="Login made" onClose={onClose}>
      <p className="mb-2 text-sm font-semibold text-amber-900">The password is shown once only. Copy it before you close this.</p>
      <textarea readOnly className="input h-48 font-mono text-xs" value={note} />
      <p className="mt-2 text-xs text-slate-500">Send it from your own email. Safer still: give the password by phone and the rest by email.</p>
      <div className="mt-4 flex justify-end gap-2"><button className="btn-primary" onClick={async () => { await navigator.clipboard.writeText(note).catch(() => {}); setCopied(true); }}>{copied ? "Copied" : "Copy message"}</button><button className="btn-ghost" onClick={onClose}>Done</button></div>
    </Modal>
  );
}

function Invite({ ob, logins, act, onMade }: { ob: Setup["onboarding"]; logins: Setup["logins"]; act: (b: Record<string, unknown>) => Promise<any>; onMade: (m: MadeLogin) => void }) {
  const [name, setName] = useState(ob.contactName ?? "");
  const [email, setEmail] = useState(ob.contactEmail ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-3 text-sm">
      {logins.length > 0 && <div className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-900">Signs in: {logins.map((l) => `${l.name} (${l.email})`).join(", ")}</div>}
      {(
        <div className="grid max-w-xl gap-3 sm:grid-cols-2">
          <div><label className="label">Their name</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><label className="label">Their email</label><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div className="sm:col-span-2"><button className="btn-primary" disabled={busy || !name.trim() || !/\S+@\S+\.\S+/.test(email)} onClick={async () => {
            setBusy(true);
            try { const r = await act({ action: "invite", name, email }); onMade({ name: name.trim(), email: email.trim().toLowerCase(), password: r.password }); } catch { /* shown above */ } finally { setBusy(false); }
          }}>{logins.length ? "Add another login" : "Make their login"}</button></div>
        </div>
      )}
    </div>
  );
}

/** A past payroll, put through the portal and compared with what Sage actually produced for it. */
function Proof({ client, s, step, act, onExplain, reload }: { client: { id: string; name: string; config: ClientConfig }; s: Setup; step: SetupStep; act: (b: Record<string, unknown>) => Promise<any>; onExplain: () => void; reload: () => Promise<void> }) {
  const p = s.proofRun;
  const [f, setF] = useState({ periodStart: "", periodEnd: "", payDate: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string[]>([]);
  const [again, setAgain] = useState(false);

  const sendFile = async (files: File[]) => {
    setBusy(true); setMsg([]);
    const notes: string[] = [];
    try {
      let hours: { f: File; data: unknown[][] } | null = null, adj: { f: File; sheets: any[] } | null = null;
      for (const file of files) {
        const w = await readWorkbook(file);
        const best = w.sheets.map((sh) => ({ sh, n: applyMapping(sh.data as any, client.config.mapping).lines.length })).sort((a, b) => b.n - a.n)[0];
        if (best?.n && !hours) { hours = { f: file, data: best.sh.data }; notes.push(`${file.name}: ${best.n} pay lines read`); continue; }
        if (readAdjustmentWorkbook(w.sheets as any).read.length && !adj) { adj = { f: file, sheets: w.sheets }; notes.push(`${file.name}: adjustment sheet`); continue; }
        notes.push(`${file.name}: no pay lines could be read with the saved layout. Check the layout step first.`);
      }
      if (hours) {
        const fd = new FormData(); fd.append("file", hours.f); fd.append("sheet", JSON.stringify(hours.data));
        if (adj) { fd.append("adjustmentsFile", adj.f); fd.append("adjustments", JSON.stringify(adj.sheets)); }
        const r = await fetch(`/api/runs/${p.id}/upload`, { method: "POST", body: fd });
        if (!r.ok) notes.push(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Upload failed");
      }
      await reload();
    } catch (e) { notes.push((e as Error).message); } finally { setMsg(notes); setBusy(false); }
  };

  const sendSage = async (files: File[]) => {
    setBusy(true); setMsg([]);
    const notes: string[] = [];
    try {
      let rows: ReturnType<typeof parsePaymentSummaryPart1> | null = null;
      const rest: { f: File; data: any }[] = [];
      for (const file of files) {
        if (/\.xls$/i.test(file.name)) { notes.push(`${file.name} is an old-style Excel file. Save it as .xlsx or CSV and add it again.`); continue; }
        const data = (await readWorkbook(file)).sheets[0].data as any;
        if (!rows) { try { rows = parsePaymentSummaryPart1(data); notes.push(`${file.name}: Payment Summary Part 1, ${rows.length} people`); continue; } catch (e) { if (!(e instanceof ReportFormatError)) throw e; } }
        rest.push({ f: file, data });
      }
      for (const o of rest) {
        try { if (!rows) throw new ReportFormatError("no part 1"); rows = mergePaymentSummaryPart2(rows, o.data).rows; notes.push(`${o.f.name}: Payment Summary Part 2`); }
        catch { notes.push(`${o.f.name}: not a Sage Payment Summary we recognise`); }
      }
      if (rows) await api(`/runs/${p.id}/sage-summary`, { json: { rows, fileName: files.map((x) => x.name).join(", ") } });
      else notes.push("No Payment Summary Part 1 found. Export it from Sage for the same payroll and add it again.");
      await reload();
    } catch (e) { notes.push((e as Error).message); } finally { setMsg(notes); setBusy(false); }
  };

  const start = (
    <div className="grid max-w-xl gap-3 sm:grid-cols-3">
      <div><label className="label">Period start</label><input type="date" className="input" value={f.periodStart} onChange={(e) => setF({ ...f, periodStart: e.target.value })} /></div>
      <div><label className="label">Period end</label><input type="date" className="input" value={f.periodEnd} onChange={(e) => setF({ ...f, periodEnd: e.target.value })} /></div>
      <div><label className="label">Paid on</label><input type="date" className="input" value={f.payDate} onChange={(e) => setF({ ...f, payDate: e.target.value })} /></div>
      <div className="sm:col-span-3"><button className="btn-primary" disabled={!f.periodStart || !f.periodEnd || !f.payDate} onClick={async () => { await act({ action: "proof-run", ...f }); setAgain(false); }}>Start proof run</button></div>
    </div>
  );
  if (!p || again) return (
    <div className="space-y-3 text-sm text-slate-600">
      <p>Pick a recent payroll {client.name} has already been paid for, where you have both their file and Sage's Payment Summary. The client never sees this and nothing is paid.</p>
      {start}
      {again && <button className="text-xs font-semibold text-slate-500 underline" onClick={() => setAgain(false)}>Cancel</button>}
    </div>
  );
  const rec = p.reconciliation;
  return (
    <div className="space-y-4 text-sm">
      <div className="text-slate-600">Past payroll {date(p.periodStart)} to {date(p.periodEnd)}, paid {date(p.payDate)}{p.totals ? `. Portal read ${p.totals.employees} people, gross ${gbp(p.totals.gross)}` : ""}.</div>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-2 font-semibold">1. The client's file for that payroll {p.version > 0 && <span className="text-emerald-700">✓ {p.sourceFileName}</span>}</div>
          <Dropzone multiple accept=".xlsx,.csv" onFiles={sendFile} title={busy ? "Reading…" : p.version > 0 ? "Drop a different file" : "Drop their file here"} hint={client.config.adjustments ? "Hours file, plus the adjustment sheet if they send one" : "Exactly as they sent it at the time"} />
        </div>
        <div className={p.version > 0 ? "" : "pointer-events-none opacity-40"}>
          <div className="mb-2 font-semibold">2. What Sage produced for it {rec && <span className="text-emerald-700">✓</span>}</div>
          <Dropzone multiple accept=".xlsx,.xls,.csv" onFiles={sendSage} title={busy ? "Comparing…" : "Drop Sage's Payment Summary"} hint="Part 1 (and Part 2 if you have it), saved straight from Sage" />
        </div>
      </div>
      {msg.length > 0 && <ul className="space-y-1 rounded-lg bg-white px-3 py-2 ring-1 ring-slate-200">{msg.map((m, k) => <li key={k}>{m}</li>)}</ul>}
      {p.version > 0 && <p className="text-xs text-slate-500">Want to see what the portal flagged on it? <Link className="font-semibold text-brand-700" href={`/runs/${p.id}`}>Open the proof run</Link></p>}
      {rec && <ReconciliationTable recon={rec} />}
      {rec && !rec.ok && step.state === "todo" && (
        <div className="rounded-xl bg-amber-50 p-4 text-amber-900">
          <p>Each difference is either a setup mistake to fix (a wrong code or column: fix it, then drop the client's file again) or something Sage does that the client's file doesn't show. Once every one is understood, accept the proof run with the reason.</p>
          <button className="btn-primary mt-3" onClick={onExplain}>Explain the differences and accept</button>
        </div>
      )}
      <button className="text-xs font-semibold text-slate-500 underline" onClick={() => setAgain(true)}>Start again with a different past payroll</button>
    </div>
  );
}

function Live({ client, ob, steps }: { client: { id: string; name: string; config: ClientConfig }; ob: Setup["onboarding"]; steps: SetupStep[] }) {
  const skipped = steps.filter((s) => s.state === "skipped");
  return (
    <div className="space-y-4">
      <div className="card border-emerald-300 bg-emerald-50 p-6">
        <h2 className="text-lg font-semibold text-emerald-900">Live since {date(ob.liveAt)}</h2>
        <p className="mt-1 text-sm text-emerald-900">Set up as {LANES.find((l) => l.key === ob.lane)!.name.toLowerCase()} by {ob.startedBy}, made live by {ob.liveBy}. {client.name}'s payrolls now show on Today like everyone else's.</p>
        {skipped.length > 0 && <p className="mt-2 text-sm text-amber-800">Skipped: {skipped.map((s) => `${s.title.toLowerCase()} (${s.status.replace(/^Skipped by [^:]+: /, "")})`).join("; ")}</p>}
      </div>
      <div className="card p-6 text-sm text-slate-600">
        <h3 className="font-semibold text-ink">What happens next</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Open each payroll on <Link className="font-semibold text-brand-700" href={`/clients/${client.id}/runs`}>Pay runs</Link>. The client sees the deadline, 48 hours before pay day.</li>
          <li>{ob.lane === "template" ? "The client downloads the template from their payroll page, with their people already in it." : "If the client changes their file, the payroll stops and asks someone to match the new column. Nothing is guessed."}</li>
          <li>Watch the first two payrolls closely: the proof run checked one past payroll, not every situation.</li>
        </ul>
      </div>
    </div>
  );
}
