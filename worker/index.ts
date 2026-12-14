import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { drizzle } from "drizzle-orm/d1";
import { and, asc, desc, eq, getTableColumns, inArray, max, sql } from "drizzle-orm";
import { z } from "zod";
import * as schema from "./db/schema";
import { clients, users, employees, payRuns, issues, messages, documents, invoices, auditLog, type RunStatus } from "./db/schema";
import { canAccessClient, endSession, requireStaff, requireUser, startSession, verifyPassword, type SessionUser } from "./auth";
import type { AppEnv } from "./types";
import type { PayLine } from "../src/engine";
import {
  applyMapping, canonicalRef, runChecks, totals, buildSageLines, sageCsv, sageTotal, checkBankFile,
  readAdjustmentWorkbook, adjustmentActions, missingSageRefs,
  evaluateChecklist, CHECKLIST_V6, round2, parseAnyBankCsv, answersFor, waitingOnClient, lineGross, reconcile, type Employee, type ClientConfig, type Sheet, type PaymentSummaryRow,
} from "../src/engine";
import { missedRun } from "../src/engine/employeeInfo";

const app = new Hono<AppEnv>();
app.use("*", secureHeaders());

// D1 (SQLite, EU jurisdiction): no connection to open or close.
app.use("/api/*", async (c, next) => { c.set("db", drizzle(c.env.DB, { schema })); await next(); });

const audit = (c: { get: (k: "db" | "user") => any }, action: string, ids: { clientId?: string | null; payRunId?: string | null }, detail?: unknown) =>
  c.get("db").insert(auditLog).values({ actor: `${c.get("user").name} (${c.get("user").role})`, action, clientId: ids.clientId ?? null, payRunId: ids.payRunId ?? null, detail: detail ?? null });

/**
 * D1 allows at most 100 bound values per statement and a limited number of statements per request
 * (50 on the free Workers plan), so many-row writes go in as few multi-row statements as possible.
 */
const perStatement = (table: any) => Math.max(1, Math.floor(100 / Object.keys(getTableColumns(table)).length));
async function insertMany(db: any, table: any, rows: any[]) {
  const n = perStatement(table);
  for (let i = 0; i < rows.length; i += n) await db.insert(table).values(rows.slice(i, i + n));
}
type EmployeeRow = typeof employees.$inferInsert;
/** Writes whole employee rows (merged in memory beforehand): one statement per few employees instead of one per field change. */
async function upsertEmployees(db: any, rows: EmployeeRow[]) {
  const cols = getTableColumns(employees);
  const set = Object.fromEntries(Object.entries(cols).filter(([k]) => k !== "id").map(([k, col]) => [k, sql.raw(`excluded."${(col as { name: string }).name}"`)]));
  const n = perStatement(employees);
  for (let i = 0; i < rows.length; i += n) {
    const chunk = rows.slice(i, i + n).map((r) => ({ ...r, id: r.id ?? crypto.randomUUID() }));
    await db.insert(employees).values(chunk).onConflictDoUpdate({ target: employees.id, set });
  }
}

// ---------- Auth ----------
app.post("/api/login", async (c) => {
  const body = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(await c.req.json());
  if (!body.success) return c.json({ error: "Enter your email and password" }, 400);
  const [u] = await c.get("db").select().from(users).where(eq(users.email, body.data.email.toLowerCase()));
  if (!u || !(await verifyPassword(body.data.password, u.passwordHash))) return c.json({ error: "Email or password is wrong" }, 401);
  const session: SessionUser = { id: u.id, name: u.name, email: u.email, role: u.role, clientId: u.clientId };
  await startSession(c, session);
  return c.json(session);
});
app.post("/api/logout", (c) => { endSession(c); return c.json({ ok: true }); });

app.use("/api/*", requireUser);
app.get("/api/me", (c) => c.json(c.get("user")));

// ---------- Helpers ----------
async function loadRun(c: any, runId: string) {
  const [run] = await c.get("db").select().from(payRuns).where(eq(payRuns.id, runId));
  if (!run || !canAccessClient(c.get("user"), run.clientId)) return null;
  return run as typeof payRuns.$inferSelect;
}
async function loadClient(c: any, clientId: string) {
  if (!canAccessClient(c.get("user"), clientId)) return null;
  const [cl] = await c.get("db").select().from(clients).where(eq(clients.id, clientId));
  return cl as typeof clients.$inferSelect | undefined;
}
/** If this payroll's 48-hour cut-off has passed, a change made now goes into the next payroll: mark it so staff know. */
async function lateMark(c: any, clientId: string): Promise<{ details: Record<string, string>; late: { payDate: string } | null }> {
  const runs = await c.get("db").select({ payDate: payRuns.payDate, status: payRuns.status }).from(payRuns).where(eq(payRuns.clientId, clientId));
  const r = missedRun(runs as { payDate: string; status: string }[]);
  return r ? { details: { afterCutoffOf: r.payDate }, late: { payDate: r.payDate } } : { details: {}, late: null };
}
const toEngineEmployee = (e: typeof employees.$inferSelect): Employee => ({
  employeeRef: e.employeeRef, forename: e.forename, surname: e.surname, dateOfBirth: e.dateOfBirth, niNumber: e.niNumber,
  sortCode: e.sortCode, accountNumber: e.accountNumber, isApprentice: e.isApprentice, apprenticeStartDate: e.apprenticeStartDate,
  startDate: e.startDate, leaveDate: e.leaveDate, holidayBalanceHours: e.holidayBalanceHours,
  sageRef: (e.details as Record<string, string> | null)?.sageRef ?? null,
  // Bank details that came from a client (typed by them, or emailed in and typed by staff) are used only once the bureau has phoned to confirm.
  bankUnverified: !!e.sortCode && !e.bankVerifiedBy && (String((e.details as Record<string, string> | null)?.addedBy ?? "").includes("(client)") || !!(e.details as Record<string, string> | null)?.bankNeedsPhoneCheck),
});
/** Bank details are masked for everyone except in the bureau's own verification screen. */
const maskEmployee = (e: typeof employees.$inferSelect, full = false) => ({
  ...e,
  accountNumber: e.accountNumber ? (full ? e.accountNumber : `****${e.accountNumber.slice(-4)}`) : null,
  niNumber: e.niNumber ? (full ? e.niNumber : `${e.niNumber.slice(0, 2)}****${e.niNumber.slice(-1)}`) : null,
});
async function currentIssues(c: any, run: typeof payRuns.$inferSelect) {
  return c.get("db").select().from(issues).where(and(eq(issues.payRunId, run.id), eq(issues.version, run.version))).orderBy(asc(issues.severity), asc(issues.employeeRef));
}
async function setStatus(c: any, run: typeof payRuns.$inferSelect, status: RunStatus) {
  await c.get("db").update(payRuns).set({ status, updatedAt: new Date() }).where(eq(payRuns.id, run.id));
  await audit(c, `Status changed to ${status}`, { clientId: run.clientId, payRunId: run.id });
}

// ---------- Clients ----------
app.get("/api/clients", async (c) => {
  const u = c.get("user");
  const db = c.get("db");
  const rows = u.role === "staff" ? await db.select().from(clients).orderBy(asc(clients.name)) : await db.select().from(clients).where(eq(clients.id, u.clientId!));
  const runs = await db.select().from(payRuns).orderBy(desc(payRuns.payDate));
  return c.json(rows.map((cl) => ({ id: cl.id, name: cl.name, payFrequency: cl.config.payFrequency, latestRun: runs.find((r) => r.clientId === cl.id) ?? null })));
});

app.get("/api/clients/:id", async (c) => {
  const cl = await loadClient(c, c.req.param("id")!);
  if (!cl) return c.json({ error: "Not found" }, 404);
  return c.json(cl);
});

app.put("/api/clients/:id/config", requireStaff, async (c) => {
  const cl = await loadClient(c, c.req.param("id")!);
  if (!cl) return c.json({ error: "Not found" }, 404);
  const config = (await c.req.json()) as ClientConfig;
  await c.get("db").update(clients).set({ config, name: config.clientName || cl.name }).where(eq(clients.id, cl.id));
  await audit(c, "Mapping and rules updated", { clientId: cl.id }, { before: cl.config, after: config });
  return c.json({ ok: true });
});

// ---------- Employees ----------
app.get("/api/clients/:id/employees", async (c) => {
  if (!canAccessClient(c.get("user"), c.req.param("id")!)) return c.json({ error: "Not found" }, 404);
  const rows = await c.get("db").select().from(employees).where(eq(employees.clientId, c.req.param("id")!)).orderBy(asc(employees.surname));
  return c.json(rows.map((e) => maskEmployee(e)));
});

const employeeInput = z.object({
  employeeRef: z.string().min(1).transform(canonicalRef), forename: z.string().min(1), surname: z.string().min(1),
  dateOfBirth: z.string().nullable().optional(), niNumber: z.string().nullable().optional(),
  sortCode: z.string().nullable().optional(), accountNumber: z.string().nullable().optional(),
  isApprentice: z.boolean().optional(), apprenticeStartDate: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(), leaveDate: z.string().nullable().optional(),
  holidayBalanceHours: z.number().nullable().optional(),
  details: z.record(z.string(), z.string()).optional(),
});

/** Bulk import from the onboarding template (already mapped in the browser). Staff only: bank details need verification. */
app.post("/api/clients/:id/employees/import", requireStaff, async (c) => {
  const clientId = c.req.param("id")!;
  const rows = z.array(employeeInput).parse(await c.req.json());
  const db = c.get("db");
  let created = 0, updated = 0;
  const existingRows = await db.select().from(employees).where(eq(employees.clientId, clientId));
  const byRef = new Map(existingRows.map((e) => [e.employeeRef, e]));
  const out: EmployeeRow[] = [];
  for (const r of rows) {
    // Only fields present in the upload are written, so a file without bank columns never clears stored bank details.
    const values = {
      ...r, clientId, updatedAt: new Date(),
      ...(r.niNumber !== undefined && { niNumber: r.niNumber?.replace(/\s/g, "").toUpperCase() || null }),
      ...(r.sortCode !== undefined && { sortCode: r.sortCode?.replace(/\D/g, "") || null, bankVerifiedBy: r.sortCode ? c.get("user").name : null }),
      ...(r.accountNumber !== undefined && { accountNumber: r.accountNumber?.replace(/\D/g, "") || null }),
    };
    const existing = byRef.get(r.employeeRef);
    out.push(existing ? { ...existing, ...values } : values);
    if (existing) updated++; else created++;
  }
  await upsertEmployees(db, out);
  await audit(c, "Employees imported", { clientId }, { created, updated });
  return c.json({ created, updated });
});

/**
 * Import from Sage's "Employee Details - Personal" report (parsed in the browser). Sage is the record for date of birth,
 * NI number and start date, so only those are updated. Bank details and holiday balances are never touched here.
 */
const sageEmployeeInput = z.object({
  employeeRef: z.string().min(1).transform(canonicalRef), forename: z.string(), surname: z.string(),
  dateOfBirth: z.string().nullable(), niNumber: z.string().nullable(), startDate: z.string().nullable(),
  niCategory: z.string().nullable().optional(), taxCode: z.string().nullable().optional(), payFrequency: z.string().nullable().optional(), payMethod: z.string().nullable().optional(),
  sageRef: z.string().nullable().optional(),
});
app.post("/api/clients/:id/employees/import-sage", requireStaff, async (c) => {
  const clientId = c.req.param("id")!;
  const rows = z.array(sageEmployeeInput).max(5000).parse(await c.req.json());
  const db = c.get("db");
  let created = 0, updated = 0;
  const byRef = new Map((await db.select().from(employees).where(eq(employees.clientId, clientId))).map((e) => [e.employeeRef, e]));
  const out: EmployeeRow[] = [];
  for (const r of rows) {
    const existing = byRef.get(r.employeeRef);
    const sageDetails = Object.fromEntries(Object.entries({ niCategory: r.niCategory, payFrequency: r.payFrequency, payMethod: r.payMethod, sageRef: r.sageRef }).filter(([, v]) => v)) as Record<string, string>;
    const values = { dateOfBirth: r.dateOfBirth, niNumber: r.niNumber, startDate: r.startDate, updatedAt: new Date() };
    if (existing) { out.push({ ...existing, ...values, details: { ...(existing.details ?? {}), ...sageDetails } }); updated++; }
    else { out.push({ ...values, clientId, employeeRef: r.employeeRef, forename: r.forename || "?", surname: r.surname || "?", details: sageDetails }); created++; }
  }
  await upsertEmployees(db, out);
  await audit(c, "Employees updated from Sage Employee Details report", { clientId }, { created, updated });
  return c.json({ created, updated });
});

/** Default deadlines: hours due 4 days before pay day at 12:00, approval the day before at 15:00 (UK time, winter offset). */
function defaultDeadlines(payDate: string, dataDueAt?: string, approveBy?: string) {
  const at = (days: number, hh: string) => { const d = new Date(`${payDate}T${hh}:00Z`); d.setUTCDate(d.getUTCDate() - days); return d; };
  return { dataDueAt: dataDueAt ? new Date(dataDueAt) : at(4, "12:00"), approveBy: approveBy ? new Date(approveBy) : at(1, "15:00") };
}

/** Client (or staff) picks a set answer for a flagged item. Client-clearable items close; bureau items keep waiting for sign-off. */
app.post("/api/issues/:id/answer", async (c) => {
  const body = z.object({ answer: z.string().min(1).max(200) }).parse(await c.req.json());
  const db = c.get("db");
  const [iss] = await db.select().from(issues).where(eq(issues.id, c.req.param("id")!));
  if (!iss) return c.json({ error: "Not found" }, 404);
  const run = await loadRun(c, iss.payRunId);
  if (!run) return c.json({ error: "Not found" }, 404);
  if (!["client_fixing", "bureau_review"].includes(run.status)) return c.json({ error: "This payroll is already being processed. Message us to change it." }, 409);
  const allowed = answersFor(iss.code, iss.clearableBy).filter((a) => a.effect === "answer").map((a) => a.label);
  if (!allowed.includes(body.answer)) return c.json({ error: "That answer isn't available for this item" }, 400);
  const u = c.get("user");
  const closes = iss.clearableBy === "client" && iss.severity !== "blocker";
  await db.update(issues).set({
    clientAnswer: body.answer, clientAnswerBy: u.name, clientAnswerAt: new Date(),
    ...(closes ? { status: "accepted" as const, resolution: body.answer, resolvedBy: `${u.name} (${u.role})`, resolvedAt: new Date() } : {}),
  }).where(eq(issues.id, iss.id));
  await audit(c, `Answered: ${iss.title}`, { clientId: run.clientId, payRunId: run.id }, { answer: body.answer });
  return c.json({ ok: true, closed: closes });
});

/**
 * Missing employee details (no date of birth, no NI number) accepted as they are for this payroll, all at once.
 * The gaps stay on People (and with staff) to be filled in; only the payroll stops waiting for them.
 */
const MISSING_DETAIL_CODES = ["MISSING_DOB", "MISSING_NI"];
app.post("/api/runs/:id/accept-missing", async (c) => {
  const { codes } = z.object({ codes: z.array(z.enum(MISSING_DETAIL_CODES as [string, ...string[]])).min(1) }).parse(await c.req.json());
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  if (!["client_fixing", "bureau_review"].includes(run.status)) return c.json({ error: "This payroll is already being processed. Message us to change it." }, 409);
  const db = c.get("db");
  const open = (await currentIssues(c, run)).filter((i: any) => codes.includes(i.code) && i.status === "open" && i.clearableBy === "client" && i.severity !== "blocker");
  const u = c.get("user");
  const answer = "Accepted as it is for this payroll: details to follow on People";
  for (let k = 0; k < open.length; k += 90)
    await db.update(issues).set({ clientAnswer: answer, clientAnswerBy: u.name, clientAnswerAt: new Date(), status: "accepted", resolution: answer, resolvedBy: `${u.name} (${u.role})`, resolvedAt: new Date() })
      .where(inArray(issues.id, open.slice(k, k + 90).map((i: any) => i.id)));
  await audit(c, `${open.length} missing details accepted as they are for this payroll`, { clientId: run.clientId, payRunId: run.id }, { codes, count: open.length });
  return c.json({ ok: true, accepted: open.length });
});

app.post("/api/issues/:id/unanswer", async (c) => {
  const db = c.get("db");
  const [iss] = await db.select().from(issues).where(eq(issues.id, c.req.param("id")!));
  if (!iss) return c.json({ error: "Not found" }, 404);
  const run = await loadRun(c, iss.payRunId);
  if (!run || !["client_fixing", "bureau_review"].includes(run.status)) return c.json({ error: "Not found" }, 404);
  if (iss.status === "signed_off") return c.json({ error: "Already signed off by the bureau" }, 409);
  await db.update(issues).set({ clientAnswer: null, clientAnswerBy: null, clientAnswerAt: null, status: "open", resolution: null, resolvedBy: null, resolvedAt: null }).where(eq(issues.id, iss.id));
  await audit(c, `Answer undone: ${iss.title}`, { clientId: run.clientId, payRunId: run.id });
  return c.json({ ok: true });
});

/** Extra answers from an HMRC starter checklist (read from the PDF in the browser, then checked by a person). */
const starterChecklistInput = z.object({
  gender: z.enum(["Male", "Female"]).nullable().optional(),
  address: z.array(z.string().max(120)).max(6).optional(),
  postcode: z.string().max(10).optional(), country: z.string().max(60).optional(),
  statement: z.enum(["A", "B", "C"]).nullable().optional(),
  studentLoanExempt: z.boolean().nullable().optional(),
  loanPlans: z.array(z.enum(["Plan 1", "Plan 2", "Plan 4", "Postgraduate"])).max(4).optional(),
  declarationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  fromPdf: z.boolean().optional(),
}).optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Kept in employees.details as plain text, the same as onboarding-template extras. */
function starterDetails(sc: z.infer<typeof starterChecklistInput>): Record<string, string> {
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
async function readStarterRequest(c: any): Promise<{ json: unknown; file: File | null }> {
  if (!(c.req.header("content-type") ?? "").includes("multipart/form-data")) return { json: await c.req.json(), file: null };
  const form = await c.req.formData();
  const f = form.get("file");
  return { json: JSON.parse(String(form.get("data") ?? "{}")), file: f instanceof File && f.size ? f : null };
}

/** Keep the checklist itself: the employer has to hold it for the current and previous 3 tax years. */
async function storeChecklistPdf(c: any, clientId: string, payRunId: string | null, employeeRef: string, file: File | null): Promise<Record<string, string>> {
  if (!file) return {};
  if (file.size > 15 * 1024 * 1024) throw new Error("PDF over 15 MB");
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (String.fromCharCode(...head) !== "%PDF-") throw new Error("Not a PDF");
  const key = `clients/${clientId}/starters/${crypto.randomUUID()}.pdf`;
  await c.env.FILES.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: "application/pdf" } });
  const [doc] = await c.get("db").insert(documents).values({ clientId, payRunId, name: `Starter checklist ${employeeRef}.pdf`, kind: "starter_checklist", storageKey: key, visibleToClient: true, uploadedBy: c.get("user").name }).returning();
  return { starterChecklistDoc: doc.id };
}

/**
 * New starter details from the client. Only creates an employee who does not exist yet: a client can never change an
 * existing employee's bank details here (mandate fraud). Bank details stay unverified until the bureau signs off.
 */
app.post("/api/issues/:id/starter", async (c) => {
  const req = await readStarterRequest(c);
  const body = z.object({
    forename: z.string().min(1).max(80), surname: z.string().min(1).max(80), dateOfBirth: isoDate,
    niNumber: z.string().max(13).optional().default(""), sortCode: z.string().max(10), accountNumber: z.string().max(12), startDate: isoDate.optional(),
    checklist: starterChecklistInput,
  }).parse(req.json);
  const db = c.get("db");
  const [iss] = await db.select().from(issues).where(eq(issues.id, c.req.param("id")!));
  if (!iss || iss.code !== "NOT_IN_MASTER" || !iss.employeeRef) return c.json({ error: "Not found" }, 404);
  const run = await loadRun(c, iss.payRunId);
  if (!run || !["client_fixing", "bureau_review"].includes(run.status)) return c.json({ error: "Not found" }, 404);
  const sc = body.sortCode.replace(/\D/g, ""), acc = body.accountNumber.replace(/\D/g, "");
  if (sc.length !== 6 || acc.length !== 8) return c.json({ error: "Sort code needs 6 digits and account number 8 digits" }, 400);
  const ni = body.niNumber.replace(/\s/g, "").toUpperCase();
  if (ni && !/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(ni)) return c.json({ error: "That NI number doesn't look right (e.g. AB123456C)" }, 400);
  const [exists] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.clientId, run.clientId), eq(employees.employeeRef, iss.employeeRef)));
  if (exists) return c.json({ error: "This employee already exists. Message us to change their details." }, 409);
  const u = c.get("user");
  let pdf: Record<string, string>;
  try { pdf = await storeChecklistPdf(c, run.clientId, run.id, iss.employeeRef, req.file); } catch (e) { return c.json({ error: (e as Error).message }, 400); }
  await db.insert(employees).values({ clientId: run.clientId, employeeRef: iss.employeeRef, forename: body.forename, surname: body.surname, dateOfBirth: body.dateOfBirth,
    niNumber: ni || null, sortCode: sc, accountNumber: acc, startDate: body.startDate ?? run.periodStart, bankVerifiedBy: null,
    details: { ...starterDetails(body.checklist), ...pdf, addedBy: `${u.name} (${u.role})` } });
  await db.update(issues).set({ clientAnswer: body.checklist?.fromPdf ? "New starter: details supplied from their starter checklist" : "New starter: details supplied", clientAnswerBy: u.name, clientAnswerAt: new Date() }).where(eq(issues.id, iss.id));
  await audit(c, `New starter details supplied for ${iss.employeeRef}`, { clientId: run.clientId, payRunId: run.id }, { employeeRef: iss.employeeRef, bank: "supplied, not verified", checklistPdf: !!req.file, statement: body.checklist?.statement ?? null });
  return c.json({ ok: true });
});

/**
 * Add a new starter outside a pay run (staff, or the client themselves), usually from their starter checklist.
 * Only creates someone new: nobody can change an existing employee here. Bank details are optional and are held back
 * from payment until the bureau has confirmed them by phone.
 */
app.post("/api/clients/:id/employees/starter", async (c) => {
  const clientId = c.req.param("id")!;
  const cl = await loadClient(c, clientId);
  if (!cl) return c.json({ error: "Not found" }, 404);
  const req = await readStarterRequest(c);
  const body = z.object({
    employeeRef: z.string().trim().min(1).max(20).transform(canonicalRef), forename: z.string().min(1).max(80), surname: z.string().min(1).max(80), dateOfBirth: isoDate.nullable().optional(),
    niNumber: z.string().max(13).optional().default(""), startDate: isoDate.nullable().optional(),
    sortCode: z.string().max(10).optional().default(""), accountNumber: z.string().max(12).optional().default(""),
    checklist: starterChecklistInput,
  }).parse(req.json);
  const sc = body.sortCode.replace(/\D/g, ""), acc = body.accountNumber.replace(/\D/g, "");
  if ((sc || acc) && (sc.length !== 6 || acc.length !== 8)) return c.json({ error: "Sort code needs 6 digits and account number 8 digits (or leave both empty)" }, 400);
  const ni = body.niNumber.replace(/\s/g, "").toUpperCase();
  if (ni && !/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(ni)) return c.json({ error: "That NI number doesn't look right (e.g. AB123456C)" }, 400);
  const db = c.get("db");
  const [exists] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.clientId, clientId), eq(employees.employeeRef, body.employeeRef)));
  if (exists) return c.json({ error: `Employee ${body.employeeRef} already exists. ${c.get("user").role === "client" ? "Message us to change their details." : ""}`.trim() }, 409);
  let pdf: Record<string, string>;
  try { pdf = await storeChecklistPdf(c, clientId, null, body.employeeRef, req.file); } catch (e) { return c.json({ error: (e as Error).message }, 400); }
  const u = c.get("user");
  const lm = await lateMark(c, clientId);
  await db.insert(employees).values({ clientId, employeeRef: body.employeeRef, forename: body.forename, surname: body.surname, dateOfBirth: body.dateOfBirth ?? null,
    niNumber: ni || null, sortCode: sc || null, accountNumber: acc || null, startDate: body.startDate ?? null, bankVerifiedBy: null,
    details: { ...starterDetails(body.checklist), ...pdf, ...lm.details, addedBy: `${u.name} (${u.role})`, ...(sc ? { bankNeedsPhoneCheck: "yes" } : {}) } });
  await audit(c, `New starter added: ${body.employeeRef}${lm.late ? " (after cut-off: next payroll)" : ""}`, { clientId }, { employeeRef: body.employeeRef, checklistPdf: !!req.file, statement: body.checklist?.statement ?? null, bank: sc ? "entered, not verified" : "none", afterCutoffOf: lm.late?.payDate });
  return c.json({ ok: true, late: lm.late });
});

/**
 * Add many new people at once from a client's payroll file, with whatever the file holds. Anyone already set up is left
 * alone; a detail that isn't valid (NI number, bank) is left out and listed, so it shows as missing on People instead.
 */
app.post("/api/clients/:id/employees/starters", async (c) => {
  const clientId = c.req.param("id")!;
  const cl = await loadClient(c, clientId);
  if (!cl) return c.json({ error: "Not found" }, 404);
  const { people } = z.object({ people: z.array(z.object({
    employeeRef: z.string().trim().min(1).max(20).transform(canonicalRef), forename: z.string().max(80), surname: z.string().max(80), dateOfBirth: isoDate.nullable().optional(),
    niNumber: z.string().max(13).optional().default(""), startDate: isoDate.nullable().optional(),
    sortCode: z.string().max(10).optional().default(""), accountNumber: z.string().max(12).optional().default(""),
    checklist: starterChecklistInput,
  })).min(1).max(1000) }).parse(await c.req.json());
  const db = c.get("db");
  const have = new Set((await db.select({ ref: employees.employeeRef }).from(employees).where(eq(employees.clientId, clientId))).map((r) => r.ref));
  const u = c.get("user");
  const lm = u.role === "client" ? await lateMark(c, clientId) : { details: {}, late: null };
  const notes: string[] = [];
  const rows: EmployeeRow[] = [];
  for (const p of people) {
    const who = `${p.forename} ${p.surname}`.trim() || p.employeeRef;
    if (have.has(p.employeeRef)) { notes.push(`${who} (${p.employeeRef}) is already set up, so was left as it is.`); continue; }
    if (!p.surname && !p.forename) { notes.push(`${p.employeeRef} has no name in the file, so wasn't added.`); continue; }
    have.add(p.employeeRef);
    let ni = p.niNumber.replace(/\s/g, "").toUpperCase();
    if (ni && !/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(ni)) { notes.push(`${who}: NI number "${ni}" isn't valid, so it was left out.`); ni = ""; }
    let sc = p.sortCode.replace(/\D/g, ""), acc = p.accountNumber.replace(/\D/g, "");
    if ((sc || acc) && (sc.length !== 6 || acc.length !== 8)) { notes.push(`${who}: bank details are the wrong length, so they were left out.`); sc = ""; acc = ""; }
    rows.push({ clientId, employeeRef: p.employeeRef, forename: p.forename, surname: p.surname, dateOfBirth: p.dateOfBirth ?? null, niNumber: ni || null,
      sortCode: sc || null, accountNumber: acc || null, startDate: p.startDate ?? null, bankVerifiedBy: null,
      details: { ...starterDetails(p.checklist), ...lm.details, starterSource: "Client's payroll file", addedBy: `${u.name} (${u.role})`, ...(sc ? { bankNeedsPhoneCheck: "yes" } : {}) } });
  }
  if (rows.length) await insertMany(db, employees, rows);
  await audit(c, `${rows.length} new starters added from the payroll file${lm.late ? " (after cut-off: next payroll)" : ""}`, { clientId }, { refs: rows.map((r) => r.employeeRef), notes: notes.length, afterCutoffOf: lm.late?.payDate });
  return c.json({ added: rows.length, notes, late: lm.late });
});

/** Staff: everything needed to check a new starter before signing off, including full bank details and their checklist PDF. */
app.get("/api/issues/:id/starter-review", requireStaff, async (c) => {
  const db = c.get("db");
  const [iss] = await db.select().from(issues).where(eq(issues.id, c.req.param("id")!));
  if (!iss || !iss.employeeRef) return c.json({ error: "Not found" }, 404);
  const run = await loadRun(c, iss.payRunId);
  if (!run) return c.json({ error: "Not found" }, 404);
  const [emp] = await db.select().from(employees).where(and(eq(employees.clientId, run.clientId), eq(employees.employeeRef, iss.employeeRef)));
  if (!emp) return c.json({ employee: null });
  await audit(c, `Starter details opened for checking: ${iss.employeeRef}`, { clientId: run.clientId, payRunId: run.id });
  return c.json({ employee: maskEmployee(emp, true), documentId: (emp.details as Record<string, string> | null)?.starterChecklistDoc ?? null });
});

/**
 * Change an employee's details (client or staff), from clicking them on the People page. Kevin's call: clients can
 * change anything, bank included, because that's easiest for them. New bank details are never used until the bureau
 * has phoned the employee: they go back to unverified and show up for sign-off. Every change is in the audit trail.
 */
app.patch("/api/clients/:cid/employees/:eid", async (c) => {
  const opt = <T extends z.ZodTypeAny>(s: T) => s.nullable().optional();
  const body = z.object({
    forename: z.string().trim().min(1).max(80).optional(), surname: z.string().trim().min(1).max(80).optional(),
    dateOfBirth: opt(isoDate), niNumber: opt(z.string().max(13)), startDate: opt(isoDate), leaveDate: opt(isoDate),
    gender: opt(z.enum(["Male", "Female"])), address: opt(z.string().max(200)), postcode: opt(z.string().max(10)),
    starterStatement: opt(z.enum(["A", "B", "C"])), studentLoan: opt(z.string().max(60)),
    sortCode: opt(z.string().max(10)), accountNumber: opt(z.string().max(12)),
    bankConfirmedByPhone: z.string().trim().max(300).optional(),
  }).parse(await c.req.json());
  const clientId = c.req.param("cid")!;
  if (!canAccessClient(c.get("user"), clientId)) return c.json({ error: "Not found" }, 404);
  const u = c.get("user");
  const db = c.get("db");
  const [emp] = await db.select().from(employees).where(and(eq(employees.id, c.req.param("eid")!), eq(employees.clientId, clientId)));
  if (!emp) return c.json({ error: "Not found" }, 404);
  const set: Record<string, unknown> = {};
  const details: Record<string, string> = { ...((emp.details as Record<string, string> | null) ?? {}) };
  const changed: Record<string, { from: unknown; to: unknown }> = {};
  const col = (k: "forename" | "surname" | "dateOfBirth" | "niNumber" | "startDate" | "leaveDate", val: unknown) => {
    if (val === undefined) return;
    const to = val === "" ? null : val;
    if ((emp as any)[k] !== to) { set[k] = to; changed[k] = { from: (emp as any)[k] ?? null, to }; }
  };
  const det = (k: string, val: string | null | undefined, norm = (x: string) => x.trim()) => {
    if (val === undefined) return;
    const to = val ? norm(val) : "";
    if ((details[k] ?? "") !== to) { changed[k] = { from: details[k] ?? null, to: to || null }; if (to) details[k] = to; else delete details[k]; }
  };
  col("forename", body.forename); col("surname", body.surname); col("dateOfBirth", body.dateOfBirth); col("startDate", body.startDate); col("leaveDate", body.leaveDate);
  if (body.niNumber !== undefined) {
    const ni = (body.niNumber ?? "").replace(/\s/g, "").toUpperCase();
    if (ni && !/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(ni)) return c.json({ error: "That NI number doesn't look right (e.g. AB123456C)" }, 400);
    col("niNumber", ni || null);
  }
  det("gender", body.gender); det("address", body.address); det("postcode", body.postcode, (x) => x.trim().toUpperCase());
  det("starterStatement", body.starterStatement); det("studentLoan", body.studentLoan);
  if (body.sortCode !== undefined || body.accountNumber !== undefined) {
    const sc = (body.sortCode ?? "").replace(/\D/g, ""), acc = (body.accountNumber ?? "").replace(/\D/g, "");
    if ((sc || acc) && (sc.length !== 6 || acc.length !== 8)) return c.json({ error: "Sort code needs 6 digits and account number 8 digits" }, 400);
    if ((sc || null) !== emp.sortCode || (acc || null) !== emp.accountNumber) {
      set.sortCode = sc || null; set.accountNumber = acc || null; set.bankVerifiedBy = null;
      if (sc) details.bankNeedsPhoneCheck = "yes"; else delete details.bankNeedsPhoneCheck;
      changed.bank = { from: emp.sortCode ? `${emp.sortCode} ****${emp.accountNumber?.slice(-4)}` : null, to: sc ? `${sc} ****${acc.slice(-4)}` : null };
    }
  }
  // Staff can record the phone check here too, for a change made outside a pay run.
  if (body.bankConfirmedByPhone && u.role === "staff" && (set.sortCode ?? emp.sortCode)) {
    if (body.bankConfirmedByPhone.length < 5) return c.json({ error: "Say who you spoke to and on which number" }, 400);
    set.bankVerifiedBy = `${u.name}: ${body.bankConfirmedByPhone}`; delete details.bankNeedsPhoneCheck;
    changed.bankConfirmed = { from: null, to: body.bankConfirmedByPhone };
  }
  if (!Object.keys(changed).length) return c.json({ ok: true, changed: [] });
  const lm = u.role === "client" ? await lateMark(c, clientId) : { details: {}, late: null };
  Object.assign(details, lm.details);
  await db.update(employees).set({ ...set, details, updatedAt: new Date() }).where(eq(employees.id, emp.id));
  await audit(c, `Employee ${emp.employeeRef} changed by ${u.role}: ${Object.keys(changed).join(", ")}${lm.late ? " (after cut-off: next payroll)" : ""}`, { clientId }, { employeeRef: emp.employeeRef, changed, afterCutoffOf: lm.late?.payDate });
  return c.json({ ok: true, changed: Object.keys(changed), late: lm.late });
});

/**
 * The client matches the columns in their own hours spreadsheet. Only the column matches change: site rules, Sage
 * payment codes and pay rules stay with the bureau. Audited, so staff can see what was changed and by whom.
 */
app.post("/api/clients/:id/hours-columns", async (c) => {
  const cl = await loadClient(c, c.req.param("id")!);
  if (!cl) return c.json({ error: "Not found" }, 404);
  const { columns } = z.object({ columns: z.record(z.string().max(40), z.string().max(200)) }).parse(await c.req.json());
  if (!columns.employeeRef) return c.json({ error: "Choose the column with the employee number" }, 400);
  const config = cl.config as ClientConfig;
  const next = { ...config, mapping: { ...config.mapping, columns: columns as ClientConfig["mapping"]["columns"] } };
  await c.get("db").update(clients).set({ config: next }).where(eq(clients.id, cl.id));
  await audit(c, `Hours spreadsheet columns matched by ${c.get("user").role}`, { clientId: cl.id }, { before: config.mapping.columns, after: columns });
  return c.json({ ok: true });
});

/** Remember which columns a client's new-starter spreadsheet uses. Clients may change only this part of their settings. */
app.post("/api/clients/:id/starter-columns", async (c) => {
  const cl = await loadClient(c, c.req.param("id")!);
  if (!cl) return c.json({ error: "Not found" }, 404);
  const { columns, kind } = z.object({ columns: z.record(z.string().max(40), z.string().max(120)), kind: z.enum(["starterSheet", "payrollFile"]).optional() }).parse(await c.req.json());
  const key = kind === "payrollFile" ? "payrollFileStarterColumns" : "starterColumns";
  await c.get("db").update(clients).set({ config: { ...(cl.config as object), [key]: columns } as unknown as typeof cl.config }).where(eq(clients.id, cl.id));
  return c.json({ ok: true });
});

/** Fill a missing date of birth or NI number. Only fills blanks; changing existing details goes through the bureau. */
app.post("/api/issues/:id/details", async (c) => {
  const body = z.object({ dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), niNumber: z.string().max(13).optional() }).parse(await c.req.json());
  const db = c.get("db");
  const [iss] = await db.select().from(issues).where(eq(issues.id, c.req.param("id")!));
  if (!iss || !iss.employeeRef) return c.json({ error: "Not found" }, 404);
  const run = await loadRun(c, iss.payRunId);
  if (!run || !["client_fixing", "bureau_review"].includes(run.status)) return c.json({ error: "Not found" }, 404);
  const [emp] = await db.select().from(employees).where(and(eq(employees.clientId, run.clientId), eq(employees.employeeRef, iss.employeeRef)));
  if (!emp) return c.json({ error: "Not found" }, 404);
  const set: Record<string, unknown> = {};
  if (body.dateOfBirth && !emp.dateOfBirth) set.dateOfBirth = body.dateOfBirth;
  if (body.niNumber) {
    const ni = body.niNumber.replace(/\s/g, "").toUpperCase();
    if (!/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(ni)) return c.json({ error: "That NI number doesn't look right (e.g. QQ123456C)" }, 400);
    if (!emp.niNumber || iss.code === "BAD_NI") set.niNumber = ni;
  }
  if (!Object.keys(set).length) return c.json({ error: "Those details are already on record. Message us to change them." }, 409);
  await db.update(employees).set({ ...set, updatedAt: new Date() }).where(eq(employees.id, emp.id));
  const u = c.get("user");
  const label = set.dateOfBirth ? "Date of birth supplied" : "NI number supplied";
  const closes = iss.clearableBy === "client" && iss.severity !== "blocker";
  await db.update(issues).set({ clientAnswer: label, clientAnswerBy: u.name, clientAnswerAt: new Date(),
    ...(closes ? { status: "accepted" as const, resolution: label, resolvedBy: `${u.name} (${u.role})`, resolvedAt: new Date() } : {}) }).where(eq(issues.id, iss.id));
  await audit(c, `${label} for ${iss.employeeRef}`, { clientId: run.clientId, payRunId: run.id }, { fields: Object.keys(set) });
  return c.json({ ok: true });
});

/** Client: "Something's not right" on the reports. Goes to the run's message thread and the staff work queue. */
app.post("/api/runs/:id/query", async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  const { body } = z.object({ body: z.string().min(3).max(5000) }).parse(await c.req.json());
  const u = c.get("user");
  await c.get("db").insert(messages).values({ clientId: run.clientId, payRunId: run.id, authorName: u.name, authorRole: u.role, kind: "message", body });
  await audit(c, "Client queried the payroll reports", { clientId: run.clientId, payRunId: run.id });
  return c.json({ ok: true });
});

// ---------- Pay runs ----------
app.get("/api/clients/:id/runs", async (c) => {
  if (!canAccessClient(c.get("user"), c.req.param("id")!)) return c.json({ error: "Not found" }, 404);
  return c.json(await c.get("db").select({ id: payRuns.id, label: payRuns.label, status: payRuns.status, payDate: payRuns.payDate, periodStart: payRuns.periodStart, periodEnd: payRuns.periodEnd, totals: payRuns.totals, netPay: payRuns.netPay, dataDueAt: payRuns.dataDueAt, approveBy: payRuns.approveBy, clientApprovedAt: payRuns.clientApprovedAt })
    .from(payRuns).where(eq(payRuns.clientId, c.req.param("id")!)).orderBy(desc(payRuns.payDate)));
});

app.post("/api/clients/:id/runs", requireStaff, async (c) => {
  const body = z.object({ label: z.string().min(1), periodStart: z.string(), periodEnd: z.string(), payDate: z.string(), dataDueAt: z.string().optional(), approveBy: z.string().optional() }).parse(await c.req.json());
  const [run] = await c.get("db").insert(payRuns).values({ ...body, clientId: c.req.param("id")!, ...defaultDeadlines(body.payDate, body.dataDueAt, body.approveBy) }).returning();
  await audit(c, "Pay run created", { clientId: run.clientId, payRunId: run.id }, body);
  return c.json(run);
});

app.get("/api/runs/:id", async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  const db = c.get("db");
  const [cl] = await db.select().from(clients).where(eq(clients.id, run.clientId));
  const iss = await currentIssues(c, run);
  const docs = await db.select().from(documents).where(eq(documents.payRunId, run.id)).orderBy(desc(documents.createdAt));
  const isStaff = c.get("user").role === "staff";
  const log = await db.select().from(auditLog).where(eq(auditLog.payRunId, run.id)).orderBy(desc(auditLog.at)).limit(100);
  return c.json({
    run: { ...run, lines: undefined }, client: { id: cl.id, name: cl.name, config: cl.config }, issues: iss,
    documents: docs.filter((d) => isStaff || d.visibleToClient), audit: log,
    lineCount: run.lines?.length ?? 0,
    comparison: await compareWithPrevious(c, run),
  });
});

/** What changed since the last completed payroll: people in and out, gross. Shown to the client before approval. */
async function compareWithPrevious(c: any, run: typeof payRuns.$inferSelect) {
  if (!run.lines) return null;
  const prevs = await c.get("db").select().from(payRuns).where(and(eq(payRuns.clientId, run.clientId), eq(payRuns.status, "completed"))).orderBy(desc(payRuns.payDate));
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
 * Staff work queue: every open payroll sorted into "needs you", "waiting on client" and "on track",
 * with the reason in plain words and the next deadline. Client messages waiting for a reply count as "needs you".
 */
app.get("/api/work", requireStaff, async (c) => {
  const db = c.get("db");
  const cls = await db.select({ id: clients.id, name: clients.name }).from(clients);
  const name = (id: string) => cls.find((x) => x.id === id)?.name ?? "";
  const runs = (await db.select().from(payRuns).orderBy(asc(payRuns.payDate))) as (typeof payRuns.$inferSelect)[];
  const allIssues = await db.select({ payRunId: issues.payRunId, version: issues.version, status: issues.status, severity: issues.severity, clearableBy: issues.clearableBy, clientAnswer: issues.clientAnswer }).from(issues);
  const msgs = await db.select().from(messages).orderBy(asc(messages.createdAt));
  const items: { bucket: "needs_you" | "waiting" | "on_track"; kind: string; clientId: string; clientName: string; runId?: string; label?: string; payDate?: string; reason: string; due?: string | null; action: string; urgent?: boolean }[] = [];
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  for (const r of runs) {
    if (r.status === "completed" && r.payDate < new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10)) continue;
    const iss = allIssues.filter((i) => i.payRunId === r.id && i.version === r.version && i.severity !== "info");
    const open = iss.filter((i) => i.status === "open");
    const base = { clientId: r.clientId, clientName: name(r.clientId), runId: r.id, label: r.label, payDate: r.payDate, urgent: r.status !== "completed" && r.payDate <= soon };
    const due = (d: Date | null) => (d ? d.toISOString() : null);
    switch (r.status) {
      case "awaiting_data": items.push({ ...base, bucket: "waiting", kind: "run", reason: "Hours not sent yet", due: due(r.dataDueAt), action: "Nudge" }); break;
      case "client_fixing": {
        const clientOpen = open.filter((i) => i.clearableBy === "client").length;
        items.push({ ...base, bucket: "waiting", kind: "run", reason: clientOpen ? `Client sorting flagged items: ${iss.length - clientOpen} of ${iss.length} done` : "Client has sorted everything but not sent it yet", due: due(r.dataDueAt), action: "View" }); break;
      }
      case "bureau_review": {
        const blockers = open.length;
        items.push({ ...base, bucket: "needs_you", kind: "run", reason: blockers ? `Client sent it. ${blockers} must-fix item${blockers > 1 ? "s" : ""} for you to sign off` : "Client sent it. Nothing left to sign off: approve for Sage", action: blockers ? "Review" : "Approve" }); break;
      }
      case "approved_for_processing": items.push({ ...base, bucket: "needs_you", kind: "run", reason: "Ready to process in Sage", action: "Process now" }); break;
      case "processing": {
        const rec = r.reconciliation;
        const bad = rec ? rec.rows.filter((x) => x.statuses[0] !== "ok").length + rec.unmatchedBankPayments.length : 0;
        items.push({ ...base, bucket: "needs_you", kind: "run", reason: !rec ? "In Sage: drop in Sage's reports when done" : bad ? `Sage doesn't match what the client approved: ${bad} difference${bad > 1 ? "s" : ""}` : "Sage matches. Send to the client for approval", action: bad ? "See the differences" : "Continue", urgent: base.urgent || bad > 0 }); break;
      }
      case "awaiting_client_approval":
        if (r.clientApprovedAt) items.push({ ...base, bucket: "needs_you", kind: "run", reason: "Client approved. Pay, file and close", action: "Close" });
        else items.push({ ...base, bucket: "waiting", kind: "run", reason: "Waiting for the client to approve", due: due(r.approveBy), action: "View" });
        break;
      case "completed": items.push({ ...base, bucket: "on_track", kind: "run", reason: `Paid ${r.payDate}`, action: "View", urgent: false }); break;
    }
  }
  // Client messages with no staff reply after them.
  for (const cl of cls) {
    const thread = msgs.filter((m) => m.clientId === cl.id);
    const last = thread[thread.length - 1];
    if (last && last.authorRole === "client") items.push({ bucket: "needs_you", kind: "message", clientId: cl.id, clientName: cl.name, runId: last.payRunId ?? undefined, reason: `Client asked: "${last.body.slice(0, 120)}"`, action: "Reply", due: null });
  }
  const order = (i: (typeof items)[number]) => `${i.urgent ? 0 : 1}${i.payDate ?? "9999"}`;
  items.sort((a, b) => order(a).localeCompare(order(b)));
  return c.json({ today, items });
});

app.get("/api/runs/:id/lines", async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  return c.json(run.lines ?? []);
});

/** Upload (or re-upload) payroll data: the browser sends the parsed sheet; the server maps and checks it. */
app.post("/api/runs/:id/upload", async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  // Staff may still re-read the client's file until the client has Sage's figures to approve.
  const staffBeforeSage = c.get("user").role === "staff" && ["approved_for_processing", "processing"].includes(run.status);
  if (!["awaiting_data", "client_fixing", "bureau_review"].includes(run.status) && !staffBeforeSage) return c.json({ error: "This payroll is already being processed. Message the bureau to make a change." }, 409);
  const form = await c.req.formData();
  const file = form.get("file") as File | null;
  const sheetText = form.get("sheet");
  const statedGross = form.get("statedGross") ? Number(form.get("statedGross")) : null;
  const db = c.get("db");
  const [cl] = await db.select().from(clients).where(eq(clients.id, run.clientId));
  const emps = (await db.select().from(employees).where(eq(employees.clientId, run.clientId))).map(toEngineEmployee);
  const version = run.version + 1;

  // Hours: the new file, or (when only the adjustment sheet is re-sent) the hours already read.
  const mapped = sheetText ? applyMapping(JSON.parse(String(sheetText)) as Sheet, cl.config.mapping) : { lines: (run.lines ?? []).filter((l) => !l.extra), issues: [] };
  // A file nothing can be read from would only reach staff as a payroll of £0: ask for the columns to be matched instead.
  if (!mapped.lines.length) return c.json({ error: "We couldn't read any pay lines from this file. Match its columns (which column is the employee number, hours and so on) and try again." }, 400);

  // Adjustment sheet (salaries, additions, deductions, leavers, changes): the new one, or the last one sent for this payroll.
  const adjText = form.get("adjustments");
  const adjFile = form.get("adjustmentsFile") as File | null;
  let adjSheets: { name: string; data: Sheet }[] | null = adjText ? JSON.parse(String(adjText)) : null;
  if (adjSheets) {
    const key = `${run.clientId}/${run.id}/adjustments-v${version}.json`;
    await c.env.FILES.put(key, JSON.stringify(adjSheets));
    if (adjFile) {
      const fileKey = `${run.clientId}/${run.id}/adjustments-v${version}-${adjFile.name.replace(/[^\w.-]/g, "_")}`;
      await c.env.FILES.put(fileKey, await adjFile.arrayBuffer());
      await db.insert(documents).values({ clientId: run.clientId, payRunId: run.id, name: `${adjFile.name} (version ${version})`, kind: "source", storageKey: fileKey, visibleToClient: true, uploadedBy: c.get("user").name });
    }
    await db.insert(documents).values({ clientId: run.clientId, payRunId: run.id, name: `Adjustment sheet as read (version ${version})`, kind: "adjustments", storageKey: key, visibleToClient: false, uploadedBy: c.get("user").name });
  } else {
    const [last] = await db.select().from(documents).where(and(eq(documents.payRunId, run.id), eq(documents.kind, "adjustments"))).orderBy(desc(documents.createdAt)).limit(1);
    const obj = last ? await c.env.FILES.get(last.storageKey) : null;
    adjSheets = obj ? JSON.parse(await obj.text()) : null;
  }
  const adj = adjSheets ? readAdjustmentWorkbook(adjSheets) : null;
  const allLines = adj ? [...mapped.lines, ...adj.lines] : mapped.lines;
  const startDates = new Map(emps.map((e) => [canonicalRef(e.employeeRef), e.startDate ?? null]));
  const found = [...mapped.issues, ...(adj?.issues ?? []), ...runChecks(allLines, { config: cl.config, employees: emps, periodStart: run.periodStart, periodEnd: run.periodEnd, clientStatedGross: statedGross }),
    ...(adj ? adjustmentActions(adj, { periodStart: run.periodStart, periodEnd: run.periodEnd, startDates }) : [])];

  let sourceFileKey: string | null = null;
  if (file) {
    sourceFileKey = `${run.clientId}/${run.id}/source-v${version}-${file.name.replace(/[^\w.-]/g, "_")}`;
    await c.env.FILES.put(sourceFileKey, await file.arrayBuffer());
    await db.insert(documents).values({ clientId: run.clientId, payRunId: run.id, name: `${file.name} (version ${version})`, kind: "source", storageKey: sourceFileKey, visibleToClient: true, uploadedBy: c.get("user").name });
  }

  // Carry forward earlier decisions on identical issues so people do not re-confirm the same thing after a re-upload.
  const previous = await db.select().from(issues).where(and(eq(issues.payRunId, run.id), eq(issues.version, run.version)));
  const key = (i: { code: string; employeeRef?: string | null; title: string }) => `${i.code}|${i.employeeRef ?? ""}|${i.title}`;
  const decided = new Map(previous.filter((p) => p.status !== "open" || p.clientAnswer).map((p) => [key(p), p]));
  // Staff re-reading a file the client already sent keeps it with staff, unless the new read needs the client.
  const nextStatus = c.get("user").role === "staff" && ["bureau_review", "approved_for_processing", "processing"].includes(run.status)
    && !found.some((i) => { const p = decided.get(key(i)); return waitingOnClient({ ...i, status: p?.status ?? "open", clientAnswer: p?.clientAnswer ?? null }); }) ? "bureau_review" : "client_fixing";
  if (found.length) await insertMany(db, issues, found.map((i) => {
    const prev = decided.get(key(i));
    return { payRunId: run.id, version, code: i.code, severity: i.severity, clearableBy: i.clearableBy, employeeRef: i.employeeRef ?? null, rowNumbers: i.rowNumbers ?? null, title: i.title, detail: i.detail,
      status: prev?.status ?? "open", resolution: prev?.resolution ?? null, resolvedBy: prev?.resolvedBy ?? null, resolvedAt: prev?.resolvedAt ?? null,
      clientAnswer: prev?.clientAnswer ?? null, clientAnswerBy: prev?.clientAnswerBy ?? null, clientAnswerAt: prev?.clientAnswerAt ?? null };
  }));

  await db.update(payRuns).set({ version, lines: allLines, totals: totals(allLines, statedGross), clientStatedGross: statedGross?.toFixed(2) ?? null,
    sourceFileName: file?.name ?? run.sourceFileName, sourceFileKey: sourceFileKey ?? run.sourceFileKey, status: nextStatus, sageFileAt: null, updatedAt: new Date() }).where(eq(payRuns.id, run.id));
  await audit(c, `Test run on uploaded data (version ${version})`, { clientId: run.clientId, payRunId: run.id }, { lines: allLines.length, adjustments: adj?.lines.length ?? 0, blockers: found.filter((i) => i.severity === "blocker").length, warnings: found.filter((i) => i.severity === "warning").length });
  return c.json({ version, lines: allLines.length, issues: found.length });
});

/** Accept a warning (client or staff, with reason) or sign off a blocker (staff only, with reason). */
app.post("/api/issues/:id/resolve", async (c) => {
  const body = z.object({ action: z.enum(["accept", "signoff", "reopen"]), reason: z.string().optional(), checked: z.array(z.string().max(60)).max(30).optional() }).parse(await c.req.json());
  const db = c.get("db");
  const [iss] = await db.select().from(issues).where(eq(issues.id, c.req.param("id")!));
  if (!iss) return c.json({ error: "Not found" }, 404);
  const run = await loadRun(c, iss.payRunId);
  if (!run) return c.json({ error: "Not found" }, 404);
  const u = c.get("user");
  if (["processing", "awaiting_client_approval", "completed"].includes(run.status)) return c.json({ error: "Payroll is already being processed" }, 409);
  if (body.action !== "reopen" && (!body.reason || body.reason.trim().length < 5)) return c.json({ error: "Please give a reason (at least a few words). It is kept in the audit trail." }, 400);
  if (body.action === "accept" && (iss.severity === "blocker" || iss.clearableBy === "bureau") && u.role !== "staff") return c.json({ error: "This needs the bureau to sign it off. Fix the data and re-upload, or message the bureau." }, 403);
  if (body.action === "signoff" && u.role !== "staff") return c.json({ error: "Only the bureau can sign off" }, 403);
  const status = body.action === "reopen" ? "open" : body.action === "accept" ? "accepted" : "signed_off";
  await db.update(issues).set({ status, resolution: body.reason ?? null, resolvedBy: body.action === "reopen" ? null : `${u.name} (${u.role})`, resolvedAt: body.action === "reopen" ? null : new Date() }).where(eq(issues.id, iss.id));
  if (status === "signed_off" && ["BANK_UNVERIFIED", "NOT_IN_MASTER"].includes(iss.code) && iss.employeeRef)
    await db.update(employees).set({ bankVerifiedBy: `${u.name}: ${body.reason}`, updatedAt: new Date() }).where(and(eq(employees.clientId, run.clientId), eq(employees.employeeRef, iss.employeeRef)));
  await audit(c, `Issue ${status}: ${iss.title}`, { clientId: run.clientId, payRunId: run.id }, { reason: body.reason, ...(body.checked ? { checked: body.checked } : {}) });
  return c.json({ ok: true });
});

/**
 * Staff: sign off many items of the same kind at once, with one recorded reason (e.g. "135 people have no bank
 * details"). Never for things that need a per-person check: new starters, client-supplied bank details, minimum wage.
 */
const NO_BULK_SIGNOFF = ["BANK_UNVERIFIED", "NOT_IN_MASTER", "NMW_BREACH", "NMW_AGE_UNKNOWN"];
app.post("/api/runs/:id/signoff-many", requireStaff, async (c) => {
  const { ids, reason } = z.object({ ids: z.array(z.string()).min(1).max(2000), reason: z.string().trim().min(5).max(500) }).parse(await c.req.json());
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  if (["processing", "awaiting_client_approval", "completed"].includes(run.status)) return c.json({ error: "Payroll is already being processed" }, 409);
  const want = new Set(ids);
  const list = (await currentIssues(c, run)).filter((i: any) => want.has(i.id) && i.status === "open" && !NO_BULK_SIGNOFF.includes(i.code));
  const u = c.get("user");
  for (let k = 0; k < list.length; k += 90)
    await c.get("db").update(issues).set({ status: "signed_off", resolution: reason, resolvedBy: `${u.name} (${u.role})`, resolvedAt: new Date() })
      .where(inArray(issues.id, list.slice(k, k + 90).map((i: any) => i.id)));
  await audit(c, `${list.length} items signed off together: ${[...new Set(list.map((i: any) => i.code))].join(", ")}`, { clientId: run.clientId, payRunId: run.id }, { reason, refs: list.map((i: any) => i.employeeRef) });
  return c.json({ ok: true, signedOff: list.length });
});

/** Client: "Run final payroll". Only when every item the client can clear is fixed or accepted. */
app.post("/api/runs/:id/submit", async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  if (run.status !== "client_fixing") return c.json({ error: "Nothing to submit" }, 409);
  const open = (await currentIssues(c, run)).filter((i: any) => waitingOnClient(i));
  if (open.length) return c.json({ error: `${open.length} item(s) still need sorting first` }, 409);
  await setStatus(c, run, "bureau_review");
  return c.json({ ok: true });
});

/** Staff: approve for processing. Every issue must be closed, blockers signed off by the bureau. */
app.post("/api/runs/:id/approve", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  const open = (await currentIssues(c, run)).filter((i: any) => i.status === "open" && i.severity !== "info");
  if (open.length) return c.json({ error: `${open.length} item(s) are still open` }, 409);
  await setStatus(c, run, "approved_for_processing");
  return c.json({ ok: true });
});

app.post("/api/runs/:id/return-to-client", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  await setStatus(c, run, "client_fixing");
  return c.json({ ok: true });
});

/** Sage import file. Only once approved, and it reconciles to the approved lines before it is released. */
app.get("/api/runs/:id/sage.csv", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run || !run.lines) return c.json({ error: "Not found" }, 404);
  if (!["approved_for_processing", "processing", "awaiting_client_approval", "completed"].includes(run.status)) return c.json({ error: "Approve the payroll before producing the Sage file" }, 409);
  const [cl] = await c.get("db").select().from(clients).where(eq(clients.id, run.clientId));
  const emps = (await c.get("db").select().from(employees).where(eq(employees.clientId, run.clientId))).map(toEngineEmployee);
  const all = buildSageLines(run.lines, cl.config, emps);
  const noRef = missingSageRefs(all);
  if (noRef.length) return c.json({ error: `${noRef.length} ${noRef.length === 1 ? "person has" : "people have"} no Sage employee reference (${noRef.slice(0, 8).join(", ")}${noRef.length > 8 ? "…" : ""}). Load the Sage employee report on People, then try again.` }, 409);
  const sage = all.filter((l) => !l.deduction);
  const check = sageTotal(sage), expected = totals(run.lines).gross;
  // Pennies of rounding (at most 1p per line in the file) go through with a note; more than that is a real gap.
  const diff = round2(check - expected);
  const note = diff === 0 ? "" : `The Sage file comes to £${check.toFixed(2)}, ${Math.abs(diff * 100).toFixed(0)}p ${diff > 0 ? "more" : "less"} than the approved gross of £${expected.toFixed(2)}. ${Math.abs(diff) > Math.max(0.01, sage.length * 0.01) ? " Downloaded anyway with a recorded reason." : " That's rounding: Sage works out each payment line to the penny. Sage's own reports are what the client signs off."}`;
  const reason = (c.req.query("reason") ?? "").trim();
  if (Math.abs(diff) > Math.max(0.01, sage.length * 0.01) && reason.length < 5) return c.json({ needsReason: true, error: `The Sage file comes to ${check.toFixed(2)} but the approved gross is ${expected.toFixed(2)}, usually because some pay has no Sage payment code for its site. Check the payment codes in this client's settings.` }, 409);
  if (run.status === "approved_for_processing") await setStatus(c, run, "processing");
  await c.get("db").update(payRuns).set({ sageFileAt: new Date() }).where(eq(payRuns.id, run.id));
  await audit(c, note ? `Sage import file downloaded (difference ${diff.toFixed(2)}${reason ? `, reason: ${reason}` : ""})` : "Sage import file downloaded", { clientId: run.clientId, payRunId: run.id }, { lines: sage.length, total: check, approvedGross: expected, ...(note ? { note } : {}) });
  const name = `${cl.name}_${run.label}_SAGE_IMPORT.csv`.toUpperCase().replace(/[^A-Z0-9._-]+/g, "_");
  return new Response(sageCsv(sage, { poundSign: cl.config.sageRateWithPoundSign }), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, ...(note ? { "X-Sage-Note": encodeURIComponent(note) } : {}) } });
});

/** Sage import file for deductions from the adjustment sheet (pay advances, uniform...). Sage numbers deductions apart from payments. */
app.get("/api/runs/:id/sage-deductions.csv", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run || !run.lines) return c.json({ error: "Not found" }, 404);
  if (!["approved_for_processing", "processing", "awaiting_client_approval", "completed"].includes(run.status)) return c.json({ error: "Approve the payroll before producing the Sage file" }, 409);
  const [cl] = await c.get("db").select().from(clients).where(eq(clients.id, run.clientId));
  const emps = (await c.get("db").select().from(employees).where(eq(employees.clientId, run.clientId))).map(toEngineEmployee);
  const all = buildSageLines(run.lines, cl.config, emps);
  const noRef = missingSageRefs(all);
  if (noRef.length) return c.json({ error: `${noRef.length} people have no Sage employee reference. Load the Sage employee report on People, then try again.` }, 409);
  const ded = all.filter((l) => l.deduction);
  if (!ded.length) return c.json({ error: "No deductions in this payroll" }, 404);
  await audit(c, "Sage deductions import file downloaded", { clientId: run.clientId, payRunId: run.id }, { lines: ded.length, total: round2(ded.reduce((a, l) => a + l.rate, 0)) });
  const name = `${cl.name}_${run.label}_SAGE_DEDUCTIONS.csv`.toUpperCase().replace(/[^A-Z0-9._-]+/g, "_");
  return new Response(sageCsv(ded, { poundSign: cl.config.sageRateWithPoundSign }).replace("Payment Reference", "Deduction Reference"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` } });
});

/** Re-runs the employee-by-employee tie-out from what is stored: approved lines, Sage summary, latest bank file. */
async function refreshReconciliation(c: any, run: typeof payRuns.$inferSelect, summary: PaymentSummaryRow[] | null) {
  if (!summary?.length || !run.lines) return null;
  const db = c.get("db");
  const [bankDoc] = await db.select().from(documents).where(and(eq(documents.payRunId, run.id), eq(documents.kind, "bank_file"))).orderBy(desc(documents.createdAt)).limit(1);
  const obj = bankDoc ? await c.env.FILES.get(bankDoc.storageKey) : null;
  const bank = obj ? parseAnyBankCsv(await obj.text()) : null;
  const emps = await db.select().from(employees).where(eq(employees.clientId, run.clientId));
  return reconcile({ approvedLines: run.lines, summary, bank, employees: emps as Employee[] });
}

/** Staff upload the bank file (either layout) and, if needed, override net pay and pension; the portal reconciles them. */
app.post("/api/runs/:id/outputs", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  const form = await c.req.formData();
  const netPay = form.get("netPay") ? round2(Number(form.get("netPay"))) : run.netPay ? Number(run.netPay) : undefined;
  const pension = form.get("pensionTotal") ? Number(form.get("pensionTotal")) : null;
  const bank = form.get("bankFile") as File | null;
  let bankCheck = run.bankCheck, matches = run.bankFileMatchesNet;
  if (bank) {
    const text = await bank.text();
    let parsed;
    try { parsed = parseAnyBankCsv(text); } catch (e) { return c.json({ error: (e as Error).message }, 400); }
    bankCheck = checkBankFile(parsed, { netPay, employees: run.totals?.employees });
    matches = netPay !== undefined && parsed.total === netPay;
    const key = `${run.clientId}/${run.id}/bank-${Date.now()}.csv`;
    await c.env.FILES.put(key, text);
    await c.get("db").insert(documents).values({ clientId: run.clientId, payRunId: run.id, name: bank.name, kind: "bank_file", storageKey: key, visibleToClient: false, uploadedBy: c.get("user").name });
  }
  const reconciliation = await refreshReconciliation(c, run, run.sageSummary);
  await c.get("db").update(payRuns).set({ netPay: netPay?.toFixed(2) ?? null, pensionTotal: pension?.toFixed(2) ?? run.pensionTotal, bankCheck, bankFileMatchesNet: matches, reconciliation: reconciliation ?? run.reconciliation, updatedAt: new Date() }).where(eq(payRuns.id, run.id));
  await audit(c, "Sage outputs recorded", { clientId: run.clientId, payRunId: run.id }, { netPay, pension, bankFile: bank?.name, bankCheck });
  return c.json({ bankCheck, matches, reconciliation });
});

/** Sage Payment Summary (Part 1, optionally merged with Part 2), parsed in the browser. Fills net pay and pension. */
const summaryRow = z.object({
  employeeRef: z.string(), name: z.string(), gross: z.number(), paye: z.number(), employeeNic: z.number(), employeePension: z.number(),
  studentLoan: z.number(), ssp: z.number(), net: z.number(),
  niableEarnings: z.number().optional(), employerNic: z.number().optional(), employerPension: z.number().optional(), taxCode: z.string().optional(), niCategory: z.string().optional(),
});
app.post("/api/runs/:id/sage-summary", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  if (!run.lines) return c.json({ error: "Upload and approve the client's data first" }, 400);
  const body = z.object({ rows: z.array(summaryRow).min(1).max(5000), fileName: z.string().max(200).optional() }).parse(await c.req.json());
  const summary = body.rows;
  const net = round2(summary.reduce((a, r) => a + r.net, 0));
  const pension = round2(summary.reduce((a, r) => a + r.employeePension + (r.employerPension ?? 0), 0));
  const reconciliation = await refreshReconciliation(c, run, summary);
  let bankCheck = run.bankCheck, matches = run.bankFileMatchesNet;
  if (reconciliation?.totals.bankTotal !== null && reconciliation?.totals.bankTotal !== undefined) matches = reconciliation.totals.bankTotal === net;
  await c.get("db").update(payRuns).set({ sageSummary: summary, reconciliation, netPay: net.toFixed(2), pensionTotal: pension.toFixed(2), bankCheck, bankFileMatchesNet: matches, updatedAt: new Date() }).where(eq(payRuns.id, run.id));
  const problems = reconciliation?.rows.filter((r) => r.statuses[0] !== "ok").length ?? 0;
  await audit(c, "Sage payment summary uploaded", { clientId: run.clientId, payRunId: run.id }, { file: body.fileName, employees: summary.length, net, pension, problems });
  return c.json({ reconciliation, netPay: net, pensionTotal: pension });
});

app.post("/api/runs/:id/send-for-approval", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  if (!["approved_for_processing", "processing"].includes(run.status)) return c.json({ error: "This payroll isn't at the Sage stage" }, 409);
  const body = z.object({ force: z.boolean().optional(), reason: z.string().optional() }).parse(await c.req.json().catch(() => ({})));
  // Don't let the client approve figures that don't tie to Sage, unless a named person records why.
  if (!run.reconciliation?.ok) {
    if (!body.force || !body.reason || body.reason.trim().length < 5) return c.json({ error: run.reconciliation ? "Sage doesn't match what the client approved yet" : "Drop in Sage's reports first" }, 409);
    await audit(c, "Sent for approval without a clean reconciliation", { clientId: run.clientId, payRunId: run.id }, { reason: body.reason });
  }
  await c.get("db").update(documents).set({ visibleToClient: true }).where(and(eq(documents.payRunId, run.id), eq(documents.kind, "report")));
  await setStatus(c, run, "awaiting_client_approval");
  return c.json({ ok: true });
});

// Staff take a payroll back from the client before they approve it, e.g. to add or replace Sage's reports.
app.post("/api/runs/:id/recall", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  if (run.status !== "awaiting_client_approval" || run.clientApprovedAt) return c.json({ error: "Only a payroll the client hasn't approved yet can be taken back" }, 409);
  await c.get("db").update(documents).set({ visibleToClient: false }).where(and(eq(documents.payRunId, run.id), eq(documents.kind, "report")));
  await setStatus(c, run, "processing");
  await audit(c, "Taken back from the client to change Sage reports", { clientId: run.clientId, payRunId: run.id });
  return c.json({ ok: true });
});

app.post("/api/runs/:id/client-approve", async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  if (run.status !== "awaiting_client_approval") return c.json({ error: "Nothing to approve" }, 409);
  await c.get("db").update(payRuns).set({ clientApprovedBy: c.get("user").name, clientApprovedAt: new Date() }).where(eq(payRuns.id, run.id));
  await audit(c, "Client approved payroll reports", { clientId: run.clientId, payRunId: run.id });
  return c.json({ ok: true });
});

app.post("/api/runs/:id/complete", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  // Roll holiday balances forward: + accrued this period, - hours taken. Recorded in the audit trail.
  const [cl] = await c.get("db").select().from(clients).where(eq(clients.id, run.clientId));
  const hol = cl.config.holidayRule;
  if (hol.type === "accrual" && run.lines) {
    const byRef = new Map<string, { worked: number; taken: number }>();
    for (const l of run.lines) { const v = byRef.get(l.employeeRef) ?? { worked: 0, taken: 0 }; v.worked += l.basicHours + l.overtimeHours; v.taken += l.holidayHours; byRef.set(l.employeeRef, v); }
    const changes: Record<string, { from: number | null; to: number }> = {};
    const emps = new Map((await c.get("db").select().from(employees).where(eq(employees.clientId, run.clientId))).map((e) => [e.employeeRef, e]));
    const out: EmployeeRow[] = [];
    for (const [ref, v] of byRef) {
      const e = emps.get(ref);
      if (!e) continue;
      const to = round2((e.holidayBalanceHours ?? 0) + (v.worked * hol.percent) / 100 - v.taken);
      changes[ref] = { from: e.holidayBalanceHours, to };
      out.push({ ...e, holidayBalanceHours: to, updatedAt: new Date() });
    }
    await upsertEmployees(c.get("db"), out);
    await audit(c, "Holiday balances updated", { clientId: run.clientId, payRunId: run.id }, changes);
  }
  await setStatus(c, run, "completed");
  return c.json({ ok: true });
});

// ---------- Checklist ----------
async function checklistFor(c: any, run: typeof payRuns.$inferSelect) {
  const iss = await currentIssues(c, run);
  const docs = await c.get("db").select().from(documents).where(eq(documents.payRunId, run.id));
  const [prev] = await c.get("db").select().from(payRuns).where(and(eq(payRuns.clientId, run.clientId))).orderBy(desc(payRuns.payDate));
  const previous = (await c.get("db").select().from(payRuns).where(eq(payRuns.clientId, run.clientId)).orderBy(desc(payRuns.payDate))).find((r: any) => r.payDate < run.payDate);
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

app.get("/api/runs/:id/checklist", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  return c.json(await checklistFor(c, run));
});

app.post("/api/runs/:id/checklist/:item", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  const item = CHECKLIST_V6.find((i) => i.id === c.req.param("item")!);
  if (!run || !item) return c.json({ error: "Not found" }, 404);
  if (item.mode !== "manual") return c.json({ error: "This step is checked automatically by the portal" }, 400);
  const { done, note } = z.object({ done: z.boolean(), note: z.string().optional() }).parse(await c.req.json());
  const manual = { ...run.checklistManual };
  if (done) manual[item.id] = { by: c.get("user").name, at: new Date().toISOString().slice(0, 16).replace("T", " "), note };
  else delete manual[item.id];
  await c.get("db").update(payRuns).set({ checklistManual: manual }).where(eq(payRuns.id, run.id));
  await audit(c, `Checklist: ${done ? "ticked" : "unticked"} "${item.text}"`, { clientId: run.clientId, payRunId: run.id }, { note });
  return c.json({ ok: true });
});

// ---------- Documents ----------
app.post("/api/runs/:id/documents", requireStaff, async (c) => {
  const run = await loadRun(c, c.req.param("id")!);
  if (!run) return c.json({ error: "Not found" }, 404);
  const form = await c.req.formData();
  const file = form.get("file") as File;
  const key = `${run.clientId}/${run.id}/doc-${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;
  await c.env.FILES.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
  const [doc] = await c.get("db").insert(documents).values({ clientId: run.clientId, payRunId: run.id, name: file.name, kind: String(form.get("kind") ?? "report"), storageKey: key, visibleToClient: form.get("visibleToClient") === "true", uploadedBy: c.get("user").name }).returning();
  await audit(c, `Document uploaded: ${file.name}`, { clientId: run.clientId, payRunId: run.id });
  return c.json(doc);
});

app.get("/api/documents/:id", async (c) => {
  const [doc] = await c.get("db").select().from(documents).where(eq(documents.id, c.req.param("id")!));
  const u = c.get("user");
  if (!doc || !canAccessClient(u, doc.clientId) || (u.role === "client" && !doc.visibleToClient)) return c.json({ error: "Not found" }, 404);
  const obj = await c.env.FILES.get(doc.storageKey);
  if (!obj) return c.json({ error: "File missing" }, 404);
  await audit(c, `Document downloaded: ${doc.name}`, { clientId: doc.clientId, payRunId: doc.payRunId });
  return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream", "Content-Disposition": `${c.req.query("inline") ? "inline" : "attachment"}; filename="${doc.name.replace(/"/g, "")}"` } });
});

// ---------- Messages and requests ----------
app.get("/api/clients/:id/messages", async (c) => {
  if (!canAccessClient(c.get("user"), c.req.param("id")!)) return c.json({ error: "Not found" }, 404);
  const runId = c.req.query("runId");
  const where = runId ? and(eq(messages.clientId, c.req.param("id")!), eq(messages.payRunId, runId)) : eq(messages.clientId, c.req.param("id")!);
  return c.json(await c.get("db").select().from(messages).where(where).orderBy(asc(messages.createdAt)));
});

app.post("/api/clients/:id/messages", async (c) => {
  const u = c.get("user");
  if (!canAccessClient(u, c.req.param("id")!)) return c.json({ error: "Not found" }, 404);
  const body = z.object({ body: z.string().min(1).max(5000), payRunId: z.string().uuid().nullable().optional(), kind: z.enum(["message", "request"]).default("message") }).parse(await c.req.json());
  if (body.kind === "request" && u.role !== "staff") return c.json({ error: "Only the bureau can raise requests" }, 403);
  const [m] = await c.get("db").insert(messages).values({ clientId: c.req.param("id")!, payRunId: body.payRunId ?? null, authorName: u.name, authorRole: u.role, kind: body.kind, body: body.body }).returning();
  return c.json(m);
});

app.post("/api/messages/:id/done", async (c) => {
  const [m] = await c.get("db").select().from(messages).where(eq(messages.id, c.req.param("id")!));
  if (!m || !canAccessClient(c.get("user"), m.clientId)) return c.json({ error: "Not found" }, 404);
  await c.get("db").update(messages).set({ requestDone: true }).where(eq(messages.id, m.id));
  await audit(c, `Request marked done: ${m.body.slice(0, 80)}`, { clientId: m.clientId, payRunId: m.payRunId });
  return c.json({ ok: true });
});

// ---------- Invoices (raised in the accounting system; the portal shows them and links to payment) ----------
app.get("/api/clients/:id/invoices", async (c) => {
  if (!canAccessClient(c.get("user"), c.req.param("id")!)) return c.json({ error: "Not found" }, 404);
  return c.json(await c.get("db").select().from(invoices).where(eq(invoices.clientId, c.req.param("id")!)).orderBy(desc(invoices.createdAt)));
});

app.post("/api/clients/:id/invoices", requireStaff, async (c) => {
  const body = z.object({ reference: z.string().min(1), description: z.string().min(1), amount: z.number().positive(), dueDate: z.string(), payRunId: z.string().uuid().nullable().optional(), paymentUrl: z.string().url().nullable().optional() }).parse(await c.req.json());
  const [inv] = await c.get("db").insert(invoices).values({ ...body, amount: body.amount.toFixed(2), clientId: c.req.param("id")! }).returning();
  await audit(c, `Invoice ${body.reference} added`, { clientId: inv.clientId, payRunId: inv.payRunId }, body);
  return c.json(inv);
});

app.post("/api/invoices/:id/status", requireStaff, async (c) => {
  const { status } = z.object({ status: z.enum(["unpaid", "paid", "void"]) }).parse(await c.req.json());
  await c.get("db").update(invoices).set({ status }).where(eq(invoices.id, c.req.param("id")!));
  return c.json({ ok: true });
});

// ---------- Staff dashboard ----------
app.get("/api/dashboard", requireStaff, async (c) => {
  const db = c.get("db");
  const runs = await db.select({ id: payRuns.id, clientId: payRuns.clientId, label: payRuns.label, status: payRuns.status, payDate: payRuns.payDate, version: payRuns.version, totals: payRuns.totals }).from(payRuns).orderBy(asc(payRuns.payDate));
  const cls = await db.select({ id: clients.id, name: clients.name }).from(clients);
  const openReqs = await db.select().from(messages).where(and(eq(messages.kind, "request"), eq(messages.requestDone, false)));
  const issueCounts = await db.select({ payRunId: issues.payRunId, version: max(issues.version) }).from(issues).groupBy(issues.payRunId);
  void issueCounts;
  return c.json({ runs: runs.map((r) => ({ ...r, clientName: cls.find((x) => x.id === r.clientId)?.name })), openRequests: openReqs.length });
});

app.notFound((c) => (c.req.path.startsWith("/api/") ? c.json({ error: "Not found" }, 404) : c.env.ASSETS.fetch(c.req.raw)));
app.onError((err, c) => {
  console.error(err);
  if (err instanceof z.ZodError) return c.json({ error: "Some details are missing or invalid", fields: err.issues }, 400);
  return c.json({ error: "Something went wrong. The bureau has been notified." }, 500);
});

export default app;
