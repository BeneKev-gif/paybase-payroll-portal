import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { employees } from "@/server/db/schema";
import { audit, insertMany, EmployeeRow, loadClient, lateMark, starterChecklistInput, isoDate, starterDetails } from "@/server/data";
import { canonicalRef } from "@/lib/engine";

/**
 * Add many new people at once from a client's payroll file, with whatever the file holds. Anyone already set up is left
 * alone; a detail that isn't valid (NI number, bank) is left out and listed, so it shows as missing on People instead.
 */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const clientId = ctx.params.id;
  const cl = await loadClient(ctx, clientId);
  if (!cl) return json({ error: "Not found" }, 404);
  const { people } = z.object({ people: z.array(z.object({
    employeeRef: z.string().trim().min(1).max(20).transform(canonicalRef), forename: z.string().max(80), surname: z.string().max(80), dateOfBirth: isoDate.nullable().optional(),
    niNumber: z.string().max(13).optional().default(""), startDate: isoDate.nullable().optional(),
    sortCode: z.string().max(10).optional().default(""), accountNumber: z.string().max(12).optional().default(""),
    checklist: starterChecklistInput,
  })).min(1).max(1000) }).parse(await ctx.req.json());
  const db = ctx.db;
  const have = new Set((await db.select({ ref: employees.employeeRef }).from(employees).where(eq(employees.clientId, clientId))).map((r) => r.ref));
  const u = ctx.user;
  const lm = u.role === "client" ? await lateMark(ctx, clientId) : { details: {}, late: null };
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
  await audit(ctx, `${rows.length} new starters added from the payroll file${lm.late ? " (after cut-off: next payroll)" : ""}`, { clientId }, { refs: rows.map((r) => r.employeeRef), notes: notes.length, afterCutoffOf: lm.late?.payDate });
  return json({ added: rows.length, notes, late: lm.late });
});
