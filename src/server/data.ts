/** Shared server-side helpers for the API route handlers in src/app/api. */
import { and, asc, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";
import { type Ctx } from "@/server/context";
import { canAccessClient } from "@/server/auth";
import { clients, employees, payRuns, issues, documents, auditLog, type RunStatus } from "@/server/db/schema";
import { type PayLine, canonicalRef, evaluateChecklist, CHECKLIST_V6, round2, parseAnyBankCsv, lineGross, reconcile, type Employee, type PaymentSummaryRow } from "@/lib/engine";
import { cutoffAt, missedRun, ukMidnight } from "@/lib/engine/employeeInfo";
import { workingDaysBefore } from "@/lib/engine/bankHolidays";
import { isLive, periodsToOpen } from "@/lib/engine";

export const audit = (ctx: Pick<Ctx, "db" | "user">, action: string, ids: { clientId?: string | null; payRunId?: string | null }, detail?: unknown) =>
  ctx.db.insert(auditLog).values({ actor: `${ctx.user.name} (${ctx.user.role})`, action, clientId: ids.clientId ?? null, payRunId: ids.payRunId ?? null, detail: detail ?? null });

/**
 * D1 allows at most 100 bound values per statement and a limited number of statements per request
 * (50 on the free Workers plan), so many-row writes go in as few multi-row statements as possible.
 */
export const perStatement = (table: any) => Math.max(1, Math.floor(100 / Object.keys(getTableColumns(table)).length));

export async function insertMany(db: any, table: any, rows: any[]) {
  const n = perStatement(table);
  for (let i = 0; i < rows.length; i += n) await db.insert(table).values(rows.slice(i, i + n));
}

export type EmployeeRow = typeof employees.$inferInsert;

/** Writes whole employee rows (merged in memory beforehand): one statement per few employees instead of one per field change. */
export async function upsertEmployees(db: any, rows: EmployeeRow[]) {
  const cols = getTableColumns(employees);
  const set = Object.fromEntries(Object.entries(cols).filter(([k]) => k !== "id").map(([k, col]) => [k, sql.raw(`excluded."${(col as { name: string }).name}"`)]));
  const n = perStatement(employees);
  for (let i = 0; i < rows.length; i += n) {
    const chunk = rows.slice(i, i + n).map((r) => ({ ...r, id: r.id ?? crypto.randomUUID() }));
    await db.insert(employees).values(chunk).onConflictDoUpdate({ target: employees.id, set });
  }
}

// ---------- Helpers ----------
export async function loadRun(ctx: Ctx, runId: string) {
  const [run] = await ctx.db.select().from(payRuns).where(eq(payRuns.id, runId));
  if (!run || !canAccessClient(ctx.user, run.clientId)) return null;
  if (ctx.user.role === "client") {
    // A setup proof run (a past payroll staff replay to check the setup) is never shown to the client.
    const [cl] = await ctx.db.select({ config: clients.config }).from(clients).where(eq(clients.id, run.clientId));
    if (cl?.config.onboarding?.proofRunId === run.id) return null;
  }
  return run as typeof payRuns.$inferSelect;
}

export async function loadClient(ctx: Ctx, clientId: string) {
  if (!canAccessClient(ctx.user, clientId)) return null;
  const [cl] = await ctx.db.select().from(clients).where(eq(clients.id, clientId));
  return cl as typeof clients.$inferSelect | undefined;
}

/** If this payroll's 48-hour cut-off has passed, a change made now goes into the next payroll: mark it so staff know. */
export async function lateMark(ctx: Ctx, clientId: string): Promise<{ details: Record<string, string>; late: { payDate: string } | null }> {
  const proof = await proofRunId(ctx, clientId);
  // The setup proof run replays a past payroll and is never paid, so it is never a payroll a change could miss.
  const runs = (await ctx.db.select({ id: payRuns.id, payDate: payRuns.payDate, status: payRuns.status }).from(payRuns).where(eq(payRuns.clientId, clientId))).filter((r) => r.id !== proof);
  const r = missedRun(runs as { payDate: string; status: string }[]);
  return r ? { details: { afterCutoffOf: r.payDate }, late: { payDate: r.payDate } } : { details: {}, late: null };
}

export const toEngineEmployee = (e: typeof employees.$inferSelect): Employee => ({
  employeeRef: e.employeeRef, forename: e.forename, surname: e.surname, dateOfBirth: e.dateOfBirth, niNumber: e.niNumber,
  sortCode: e.sortCode, accountNumber: e.accountNumber, isApprentice: e.isApprentice, apprenticeStartDate: e.apprenticeStartDate,
  startDate: e.startDate, leaveDate: e.leaveDate, holidayBalanceHours: e.holidayBalanceHours,
  sageRef: (e.details as Record<string, string> | null)?.sageRef ?? null,
  paidBySage: (e.details as Record<string, string> | null)?.inSage === "yes",
  // Bank details that came from a client (typed by them, or emailed in and typed by staff) are used only once the bureau has phoned to confirm.
  bankUnverified: !!e.sortCode && !e.bankVerifiedBy && (String((e.details as Record<string, string> | null)?.addedBy ?? "").includes("(client)") || !!(e.details as Record<string, string> | null)?.bankNeedsPhoneCheck),
});

/** Bank details are masked for everyone except in the bureau's own verification screen. */
export const maskEmployee = (e: typeof employees.$inferSelect, full = false) => ({
  ...e,
  accountNumber: e.accountNumber ? (full ? e.accountNumber : `****${e.accountNumber.slice(-4)}`) : null,
  niNumber: e.niNumber ? (full ? e.niNumber : `${e.niNumber.slice(0, 2)}****${e.niNumber.slice(-1)}`) : null,
});

export async function currentIssues(ctx: Ctx, run: typeof payRuns.$inferSelect) {
  return ctx.db.select().from(issues).where(and(eq(issues.payRunId, run.id), eq(issues.version, run.version))).orderBy(asc(issues.severity), asc(issues.employeeRef));
}

export async function setStatus(ctx: Ctx, run: typeof payRuns.$inferSelect, status: RunStatus) {
  await ctx.db.update(payRuns).set({ status, updatedAt: new Date() }).where(eq(payRuns.id, run.id));
  await audit(ctx, `Status changed to ${status}`, { clientId: run.clientId, payRunId: run.id });
}

export const employeeInput = z.object({
  employeeRef: z.string().min(1).transform(canonicalRef), forename: z.string().min(1), surname: z.string().min(1),
  dateOfBirth: z.string().nullable().optional(), niNumber: z.string().nullable().optional(),
  sortCode: z.string().nullable().optional(), accountNumber: z.string().nullable().optional(),
  isApprentice: z.boolean().optional(), apprenticeStartDate: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(), leaveDate: z.string().nullable().optional(),
  holidayBalanceHours: z.number().nullable().optional(),
  details: z.record(z.string(), z.string()).optional(),
});

/**
 * Import from Sage's "Employee Details - Personal" report (parsed in the browser). Sage is the record for date of birth,
 * NI number and start date, so only those are updated. Bank details and holiday balances are never touched here.
 */
export const sageEmployeeInput = z.object({
  employeeRef: z.string().min(1).transform(canonicalRef), forename: z.string(), surname: z.string(),
  dateOfBirth: z.string().nullable(), niNumber: z.string().nullable(), startDate: z.string().nullable(),
  niCategory: z.string().nullable().optional(), taxCode: z.string().nullable().optional(), payFrequency: z.string().nullable().optional(), payMethod: z.string().nullable().optional(),
  sageRef: z.string().nullable().optional(),
});

/**
 * Default deadlines. Hours and changes: Kevin's rule, 48 working hours before pay day (the same cut-off that sends late
 * changes to the next payroll). Client approval: 3pm UK time, `approveWorkingDays` working days before pay day
 * (set per payroll on its pay calendar, default 1), skipping weekends and bank holidays.
 */
export function defaultDeadlines(payDate: string, dataDueAt?: string, approveBy?: string, approveWorkingDays = 1) {
  const approveDay = workingDaysBefore(payDate, approveWorkingDays);
  return { dataDueAt: dataDueAt ? new Date(dataDueAt) : cutoffAt(payDate), approveBy: approveBy ? new Date(approveBy) : new Date(ukMidnight(approveDay) + 15 * 3600e3) };
}

/**
 * Missing employee details (no date of birth, no NI number) accepted as they are for this payroll, all at once.
 * The gaps stay on People (and with staff) to be filled in; only the payroll stops waiting for them.
 */
export const MISSING_DETAIL_CODES = ["MISSING_DOB", "MISSING_NI"];

/** Extra answers from an HMRC starter checklist (read from the PDF in the browser, then checked by a person). */
export const starterChecklistInput = z.object({
  gender: z.enum(["Male", "Female"]).nullable().optional(),
  address: z.array(z.string().max(120)).max(6).optional(),
  postcode: z.string().max(10).optional(), country: z.string().max(60).optional(),
  statement: z.enum(["A", "B", "C"]).nullable().optional(),
  studentLoanExempt: z.boolean().nullable().optional(),
  loanPlans: z.array(z.enum(["Plan 1", "Plan 2", "Plan 4", "Postgraduate"])).max(4).optional(),
  declarationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  fromPdf: z.boolean().optional(),
}).optional();

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Kept in employees.details as plain text, the same as onboarding-template extras. */
export function starterDetails(sc: z.infer<typeof starterChecklistInput>): Record<string, string> {
  if (!sc) return {};
  const d: Record<string, string> = {};
  if (sc.gender) d.gender = sc.gender;
  if (sc.address?.length) d.address = sc.address.filter(Boolean).join(", ");
  if (sc.postcode) d.postcode = sc.postcode.toUpperCase();
  if (sc.country) d.country = sc.country;
  if (sc.statement) d.starterStatement = sc.statement;
  if (sc.studentLoanExempt === true) d.studentLoan = "None (question 9: Yes)";
  else if (sc.studentLoanExempt === false) d.studentLoan = sc.loanPlans?.length ? sc.loanPlans.join(", ") : "Has a loan, plan not given";
  if (sc.declarationDate) d.starterDeclarationDate = sc.declarationDate;
  if (sc.fromPdf) d.starterSource = "Starter checklist PDF, checked on screen";
  return d;
}

/** Accepts JSON, or a form with the JSON in "data" and the checklist PDF in "file". */
export async function readStarterRequest(ctx: Ctx): Promise<{ json: unknown; file: File | null }> {
  if (!(ctx.req.headers.get("content-type") ?? "").includes("multipart/form-data")) return { json: await ctx.req.json(), file: null };
  const form = await ctx.req.formData();
  const f = form.get("file");
  return { json: JSON.parse(String(form.get("data") ?? "{}")), file: f instanceof File && f.size ? f : null };
}

/** Keep the checklist itself: the employer has to hold it for the current and previous 3 tax years. */
export async function storeChecklistPdf(ctx: Ctx, clientId: string, payRunId: string | null, employeeRef: string, file: File | null): Promise<Record<string, string>> {
  if (!file) return {};
  if (file.size > 15 * 1024 * 1024) throw new Error("PDF over 15 MB");
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (String.fromCharCode(...head) !== "%PDF-") throw new Error("Not a PDF");
  const key = `clients/${clientId}/starters/${crypto.randomUUID()}.pdf`;
  await ctx.files.put(key, await file.arrayBuffer(), "application/pdf");
  const [doc] = await ctx.db.insert(documents).values({ clientId, payRunId, name: `Starter checklist ${employeeRef}.pdf`, kind: "starter_checklist", storageKey: key, visibleToClient: true, uploadedBy: ctx.user.name }).returning();
  return { starterChecklistDoc: doc.id };
}

/** What changed since the last completed payroll: people in and out, gross. Shown to the client before approval. */
export async function compareWithPrevious(ctx: Ctx, run: typeof payRuns.$inferSelect) {
  if (!run.lines) return null;
  const prevs = await ctx.db.select().from(payRuns).where(and(eq(payRuns.clientId, run.clientId), eq(payRuns.status, "completed"))).orderBy(desc(payRuns.payDate));
  const prev = (prevs as (typeof payRuns.$inferSelect)[]).find((r) => r.payDate < run.payDate && r.lines);
  if (!prev?.lines) return null;
  const names = (ls: PayLine[]) => new Map(ls.map((l) => [l.employeeRef, `${l.forename} ${l.surname}`.trim()]));
  const now = names(run.lines), before = names(prev.lines);
  const gross = (ls: PayLine[]) => round2(ls.reduce((a, l) => a + lineGross(l), 0));
  return {
    label: prev.label, payDate: prev.payDate, grossBefore: gross(prev.lines), grossNow: gross(run.lines), peopleBefore: before.size, peopleNow: now.size,
    joined: [...now].filter(([r]) => !before.has(r)).map(([ref, name]) => ({ ref, name })),
    notPaid: [...before].filter(([r]) => !now.has(r)).map(([ref, name]) => ({ ref, name })),
  };
}

/**
 * Staff: sign off many items of the same kind at once, with one recorded reason (e.g. "135 people have no bank
 * details"). Never for things that need a per-person check: new starters, client-supplied bank details, minimum wage.
 */
export const NO_BULK_SIGNOFF = ["BANK_UNVERIFIED", "NOT_IN_MASTER", "NMW_BREACH", "NMW_AGE_UNKNOWN"];

/** Re-runs the employee-by-employee tie-out from what is stored: approved lines, Sage summary, latest bank file. */
export async function refreshReconciliation(ctx: Ctx, run: typeof payRuns.$inferSelect, summary: PaymentSummaryRow[] | null) {
  if (!summary?.length || !run.lines) return null;
  const db = ctx.db;
  const [bankDoc] = await db.select().from(documents).where(and(eq(documents.payRunId, run.id), eq(documents.kind, "bank_file"))).orderBy(desc(documents.createdAt)).limit(1);
  const obj = bankDoc ? await ctx.files.get(bankDoc.storageKey) : null;
  const bank = obj ? parseAnyBankCsv(await obj.text()) : null;
  const emps = await db.select().from(employees).where(eq(employees.clientId, run.clientId));
  return reconcile({ approvedLines: run.lines, summary, bank, employees: emps as Employee[] });
}

/** Sage Payment Summary (Part 1, optionally merged with Part 2), parsed in the browser. Fills net pay and pension. */
export const summaryRow = z.object({
  employeeRef: z.string(), name: z.string(), gross: z.number(), paye: z.number(), employeeNic: z.number(), employeePension: z.number(),
  studentLoan: z.number(), ssp: z.number(), net: z.number(),
  niableEarnings: z.number().optional(), employerNic: z.number().optional(), employerPension: z.number().optional(), taxCode: z.string().optional(), niCategory: z.string().optional(),
});

/** The made-up demo client from scripts/seed.ts: kept for demos, never offered as a real client's layout. */
export const DEMO_CLIENT_ID = "00000000-0000-4000-8000-00000000d3b0";

/**
 * Every payroll of the employer this payroll belongs to (just itself when the employer has one payroll).
 * With liveOnly (what a client login may see and switch to), payrolls still being set up are left out.
 */
export async function employerPayrolls(db: Ctx["db"], clientId: string, liveOnly = false) {
  const [me] = await db.select().from(clients).where(eq(clients.id, clientId));
  if (!me) return [];
  const emp = me.config.employer?.id;
  if (!emp) return [{ id: me.id, name: me.name, payrollName: me.config.payrollName ?? null }];
  const all = await db.select({ id: clients.id, name: clients.name, config: clients.config }).from(clients).orderBy(asc(clients.name));
  return all.filter((c) => c.config.employer?.id === emp && (!liveOnly || c.id === clientId || isLive(c.config))).map((c) => ({ id: c.id, name: c.name, payrollName: c.config.payrollName ?? null }));
}

/** The client's setup proof run, if any (see engine/onboarding). */
export async function proofRunId(ctx: Pick<Ctx, "db">, clientId: string) {
  const [cl] = await ctx.db.select({ config: clients.config }).from(clients).where(eq(clients.id, clientId));
  return cl?.config.onboarding?.proofRunId ?? null;
}

// ---------- Checklist ----------
export async function checklistFor(ctx: Ctx, run: typeof payRuns.$inferSelect) {
  const iss = await currentIssues(ctx, run);
  const docs = await ctx.db.select().from(documents).where(eq(documents.payRunId, run.id));
  const [prev] = await ctx.db.select().from(payRuns).where(and(eq(payRuns.clientId, run.clientId))).orderBy(desc(payRuns.payDate));
  const proofId = await proofRunId(ctx, run.clientId);
  // The setup proof run is a replay of a past payroll, never finalised: it isn't "the previous payroll".
  const previous = (await ctx.db.select().from(payRuns).where(eq(payRuns.clientId, run.clientId)).orderBy(desc(payRuns.payDate))).find((r: any) => r.payDate < run.payDate && r.id !== proofId);
  const ssp = run.totals ? (run.lines ?? []).reduce((a, l) => a + l.ssp, 0) : 0;
  const state = evaluateChecklist({
    previousRunFinalised: previous ? previous.status === "completed" : true,
    testRunDone: run.version > 0,
    openBlockers: iss.filter((i: any) => i.severity === "blocker" && i.status === "open").length,
    starters: iss.filter((i: any) => i.code === "NOT_IN_MASTER").length,
    sageFileProduced: !!run.sageFileAt,
    inputReconciled: !!run.sageFileAt,
    sageReconciliation: run.reconciliation ? {
      employees: run.reconciliation.rows.length,
      grossDiffs: run.reconciliation.rows.filter((r) => r.statuses.some((s) => s === "gross_differs" || s === "not_in_sage" || s === "not_in_approved")).length,
      netDiffs: run.reconciliation.rows.filter((r) => r.statuses.some((s) => s === "net_differs" || s === "no_bank_payment")).length + run.reconciliation.unmatchedBankPayments.length,
    } : null,
    statutoryPayments: `SSP £${round2(ssp).toFixed(2)}`,
    clientApproved: !!run.clientApprovedAt,
    bankFileUploaded: !!run.bankCheck,
    bankFileErrors: (run.bankCheck ?? []).filter((b) => b.level === "error").length,
    bankFileMatchesNet: run.bankFileMatchesNet,
    documentsPublished: docs.some((d: any) => d.visibleToClient && d.kind === "report"),
    changesLogged: Math.max(0, run.version - 1),
  }, run.checklistManual);
  void prev;
  return CHECKLIST_V6.map((d) => ({ ...d, ...state.find((s) => s.id === d.id)! }));
}

/** Same id for the same client and period, so two requests opening the same payroll at once make one run, not two. */
async function calendarRunId(clientId: string, periodStart: string) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`paycal:${clientId}:${periodStart}`)));
  const x = [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-5${x.slice(13, 16)}-a${x.slice(17, 20)}-${x.slice(20, 32)}`;
}

/**
 * Opens any payroll a live client's pay calendar says should be open by now (see engine/payCalendar):
 * the next payroll is always open, so the client always has somewhere to send hours. Run whenever runs are listed.
 */
export async function openCalendarRuns(db: Ctx["db"], cls: { id: string; config: import("@/lib/engine").ClientConfig }[]) {
  const due = cls.filter((c) => c.config.payCalendar && isLive(c.config));
  if (!due.length) return 0;
  const today = new Date().toISOString().slice(0, 10);
  let opened = 0;
  for (const c of due) {
    const proof = c.config.onboarding?.proofRunId;
    const existing = (await db.select({ id: payRuns.id, periodStart: payRuns.periodStart, periodEnd: payRuns.periodEnd, payDate: payRuns.payDate, status: payRuns.status, clientApprovedAt: payRuns.clientApprovedAt }).from(payRuns).where(eq(payRuns.clientId, c.id)))
      .filter((r) => r.id !== proof).map((r) => ({ ...r, done: r.status === "completed" || !!r.clientApprovedAt }));
    for (const p of periodsToOpen(c.config.payFrequency, c.config.payCalendar!, existing, today)) {
      const id = await calendarRunId(c.id, p.periodStart);
      const res = await db.insert(payRuns).values({ id, clientId: c.id, label: p.label, periodStart: p.periodStart, periodEnd: p.periodEnd, payDate: p.payDate, ...defaultDeadlines(p.payDate, undefined, undefined, c.config.payCalendar!.approveWorkingDays) }).onConflictDoNothing().returning({ id: payRuns.id });
      if (res.length) {
        opened++;
        await db.insert(auditLog).values({ actor: "Pay calendar", action: "Pay run opened by the pay calendar", clientId: c.id, payRunId: id, detail: p });
      }
    }
  }
  return opened;
}
