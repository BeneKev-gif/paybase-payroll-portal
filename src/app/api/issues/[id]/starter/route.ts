import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { employees, issues } from "@/server/db/schema";
import { audit, loadRun, starterChecklistInput, isoDate, starterDetails, readStarterRequest, storeChecklistPdf } from "@/server/data";

/**
 * New starter details from the client. Only creates an employee who does not exist yet: a client can never change an
 * existing employee's bank details here (mandate fraud). Bank details stay unverified until the bureau signs off.
 */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const req = await readStarterRequest(ctx);
  const body = z.object({
    forename: z.string().min(1).max(80), surname: z.string().min(1).max(80), dateOfBirth: isoDate,
    niNumber: z.string().max(13).optional().default(""), sortCode: z.string().max(10), accountNumber: z.string().max(12), startDate: isoDate.optional(),
    checklist: starterChecklistInput,
  }).parse(req.json);
  const db = ctx.db;
  const [iss] = await db.select().from(issues).where(eq(issues.id, ctx.params.id));
  if (!iss || iss.code !== "NOT_IN_MASTER" || !iss.employeeRef) return json({ error: "Not found" }, 404);
  const run = await loadRun(ctx, iss.payRunId);
  if (!run || !["client_fixing", "bureau_review"].includes(run.status)) return json({ error: "Not found" }, 404);
  const sc = body.sortCode.replace(/\D/g, ""), acc = body.accountNumber.replace(/\D/g, "");
  if (sc.length !== 6 || acc.length !== 8) return json({ error: "Sort code needs 6 digits and account number 8 digits" }, 400);
  const ni = body.niNumber.replace(/\s/g, "").toUpperCase();
  if (ni && !/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(ni)) return json({ error: "That NI number doesn't look right (e.g. AB123456C)" }, 400);
  const [exists] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.clientId, run.clientId), eq(employees.employeeRef, iss.employeeRef)));
  if (exists) return json({ error: "This employee already exists. Message us to change their details." }, 409);
  const u = ctx.user;
  let pdf: Record<string, string>;
  try { pdf = await storeChecklistPdf(ctx, run.clientId, run.id, iss.employeeRef, req.file); } catch (e) { return json({ error: (e as Error).message }, 400); }
  await db.insert(employees).values({ clientId: run.clientId, employeeRef: iss.employeeRef, forename: body.forename, surname: body.surname, dateOfBirth: body.dateOfBirth,
    niNumber: ni || null, sortCode: sc, accountNumber: acc, startDate: body.startDate ?? run.periodStart, bankVerifiedBy: null,
    details: { ...starterDetails(body.checklist), ...pdf, addedBy: `${u.name} (${u.role})` } });
  await db.update(issues).set({ clientAnswer: body.checklist?.fromPdf ? "New starter: details supplied from their starter checklist" : "New starter: details supplied", clientAnswerBy: u.name, clientAnswerAt: new Date() }).where(eq(issues.id, iss.id));
  await audit(ctx, `New starter details supplied for ${iss.employeeRef}`, { clientId: run.clientId, payRunId: run.id }, { employeeRef: iss.employeeRef, bank: "supplied, not verified", checklistPdf: !!req.file, statement: body.checklist?.statement ?? null });
  return json({ ok: true });
});
