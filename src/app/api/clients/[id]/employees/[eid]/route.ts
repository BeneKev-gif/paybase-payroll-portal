import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { canAccessClient } from "@/server/auth";
import { clients, employees } from "@/server/db/schema";
import { audit, lateMark, isoDate } from "@/server/data";
import { type Employee } from "@/lib/engine";

/**
 * Change an employee's details (client or staff), from clicking them on the People page. Kevin's call: clients can
 * change anything, bank included, because that's easiest for them. New bank details are never used until the bureau
 * has phoned the employee: they go back to unverified and show up for sign-off. Every change is in the audit trail.
 */
export const PATCH = route<{ id: string; eid: string }>("signed-in", async (ctx) => {
  const opt = <T extends z.ZodTypeAny>(s: T) => s.nullable().optional();
  const body = z.object({
    forename: z.string().trim().min(1).max(80).optional(), surname: z.string().trim().min(1).max(80).optional(),
    dateOfBirth: opt(isoDate), niNumber: opt(z.string().max(13)), startDate: opt(isoDate), leaveDate: opt(isoDate),
    gender: opt(z.enum(["Male", "Female"])), address: opt(z.string().max(200)), postcode: opt(z.string().max(10)),
    starterStatement: opt(z.enum(["A", "B", "C"])), studentLoan: opt(z.string().max(60)),
    sortCode: opt(z.string().max(10)), accountNumber: opt(z.string().max(12)),
    bankConfirmedByPhone: z.string().trim().max(300).optional(),
  }).parse(await ctx.req.json());
  const clientId = ctx.params.id;
  if (!canAccessClient(ctx.user, clientId)) return json({ error: "Not found" }, 404);
  const u = ctx.user;
  const db = ctx.db;
  const [emp] = await db.select().from(employees).where(and(eq(employees.id, ctx.params.eid), eq(employees.clientId, clientId)));
  if (!emp) return json({ error: "Not found" }, 404);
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
    if (ni && !/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(ni)) return json({ error: "That NI number doesn't look right (e.g. AB123456C)" }, 400);
    col("niNumber", ni || null);
  }
  det("gender", body.gender); det("address", body.address); det("postcode", body.postcode, (x) => x.trim().toUpperCase());
  det("starterStatement", body.starterStatement); det("studentLoan", body.studentLoan);
  if (body.sortCode !== undefined || body.accountNumber !== undefined) {
    const sc = (body.sortCode ?? "").replace(/\D/g, ""), acc = (body.accountNumber ?? "").replace(/\D/g, "");
    if ((sc || acc) && (sc.length !== 6 || acc.length !== 8)) return json({ error: "Sort code needs 6 digits and account number 8 digits" }, 400);
    if ((sc || null) !== emp.sortCode || (acc || null) !== emp.accountNumber) {
      set.sortCode = sc || null; set.accountNumber = acc || null; set.bankVerifiedBy = null;
      if (sc) details.bankNeedsPhoneCheck = "yes"; else delete details.bankNeedsPhoneCheck;
      changed.bank = { from: emp.sortCode ? `${emp.sortCode} ****${emp.accountNumber?.slice(-4)}` : null, to: sc ? `${sc} ****${acc.slice(-4)}` : null };
    }
  }
  // Staff can record the phone check here too, for a change made outside a pay run.
  if (body.bankConfirmedByPhone && u.role === "staff" && (set.sortCode ?? emp.sortCode)) {
    if (body.bankConfirmedByPhone.length < 5) return json({ error: "Say who you spoke to and on which number" }, 400);
    set.bankVerifiedBy = `${u.name}: ${body.bankConfirmedByPhone}`; delete details.bankNeedsPhoneCheck;
    changed.bankConfirmed = { from: null, to: body.bankConfirmedByPhone };
  }
  if (!Object.keys(changed).length) return json({ ok: true, changed: [] });
  const lm = u.role === "client" ? await lateMark(ctx, clientId) : { details: {}, late: null };
  Object.assign(details, lm.details);
  await db.update(employees).set({ ...set, details, updatedAt: new Date() }).where(eq(employees.id, emp.id));
  await audit(ctx, `Employee ${emp.employeeRef} changed by ${u.role}: ${Object.keys(changed).join(", ")}${lm.late ? " (after cut-off: next payroll)" : ""}`, { clientId }, { employeeRef: emp.employeeRef, changed, afterCutoffOf: lm.late?.payDate });
  return json({ ok: true, changed: Object.keys(changed), late: lm.late });
});
