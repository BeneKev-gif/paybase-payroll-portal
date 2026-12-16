import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { employees } from "@/server/db/schema";
import { audit, loadClient, lateMark, starterChecklistInput, isoDate, starterDetails, readStarterRequest, storeChecklistPdf } from "@/server/data";
import { canonicalRef, type Employee } from "@/lib/engine";

/**
 * Add a new starter outside a pay run (staff, or the client themselves), usually from their starter checklist.
 * Only creates someone new: nobody can change an existing employee here. Bank details are optional and are held back
 * from payment until the bureau has confirmed them by phone.
 */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const clientId = ctx.params.id;
  const cl = await loadClient(ctx, clientId);
  if (!cl) return json({ error: "Not found" }, 404);
  const req = await readStarterRequest(ctx);
  const body = z.object({
    employeeRef: z.string().trim().min(1).max(20).transform(canonicalRef), forename: z.string().min(1).max(80), surname: z.string().min(1).max(80), dateOfBirth: isoDate.nullable().optional(),
    niNumber: z.string().max(13).optional().default(""), startDate: isoDate.nullable().optional(),
    sortCode: z.string().max(10).optional().default(""), accountNumber: z.string().max(12).optional().default(""),
    checklist: starterChecklistInput,
  }).parse(req.json);
  const sc = body.sortCode.replace(/\D/g, ""), acc = body.accountNumber.replace(/\D/g, "");
  if ((sc || acc) && (sc.length !== 6 || acc.length !== 8)) return json({ error: "Sort code needs 6 digits and account number 8 digits (or leave both empty)" }, 400);
  const ni = body.niNumber.replace(/\s/g, "").toUpperCase();
  if (ni && !/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(ni)) return json({ error: "That NI number doesn't look right (e.g. AB123456C)" }, 400);
  const db = ctx.db;
  const [exists] = await db.select({ id: employees.id }).from(employees).where(and(eq(employees.clientId, clientId), eq(employees.employeeRef, body.employeeRef)));
  if (exists) return json({ error: `Employee ${body.employeeRef} already exists. ${ctx.user.role === "client" ? "Message us to change their details." : ""}`.trim() }, 409);
  let pdf: Record<string, string>;
  try { pdf = await storeChecklistPdf(ctx, clientId, null, body.employeeRef, req.file); } catch (e) { return json({ error: (e as Error).message }, 400); }
  const u = ctx.user;
  const lm = await lateMark(ctx, clientId);
  await db.insert(employees).values({ clientId, employeeRef: body.employeeRef, forename: body.forename, surname: body.surname, dateOfBirth: body.dateOfBirth ?? null,
    niNumber: ni || null, sortCode: sc || null, accountNumber: acc || null, startDate: body.startDate ?? null, bankVerifiedBy: null,
    details: { ...starterDetails(body.checklist), ...pdf, ...lm.details, addedBy: `${u.name} (${u.role})`, ...(sc ? { bankNeedsPhoneCheck: "yes" } : {}) } });
  await audit(ctx, `New starter added: ${body.employeeRef}${lm.late ? " (after cut-off: next payroll)" : ""}`, { clientId }, { employeeRef: body.employeeRef, checklistPdf: !!req.file, statement: body.checklist?.statement ?? null, bank: sc ? "entered, not verified" : "none", afterCutoffOf: lm.late?.payDate });
  return json({ ok: true, late: lm.late });
});
