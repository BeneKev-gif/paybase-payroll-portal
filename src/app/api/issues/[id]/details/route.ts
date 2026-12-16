import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { employees, issues } from "@/server/db/schema";
import { audit, loadRun } from "@/server/data";

/** Fill a missing date of birth or NI number. Only fills blanks; changing existing details goes through the bureau. */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const body = z.object({ dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), niNumber: z.string().max(13).optional() }).parse(await ctx.req.json());
  const db = ctx.db;
  const [iss] = await db.select().from(issues).where(eq(issues.id, ctx.params.id));
  if (!iss || !iss.employeeRef) return json({ error: "Not found" }, 404);
  const run = await loadRun(ctx, iss.payRunId);
  if (!run || !["client_fixing", "bureau_review"].includes(run.status)) return json({ error: "Not found" }, 404);
  const [emp] = await db.select().from(employees).where(and(eq(employees.clientId, run.clientId), eq(employees.employeeRef, iss.employeeRef)));
  if (!emp) return json({ error: "Not found" }, 404);
  const set: Record<string, unknown> = {};
  if (body.dateOfBirth && !emp.dateOfBirth) set.dateOfBirth = body.dateOfBirth;
  if (body.niNumber) {
    const ni = body.niNumber.replace(/\s/g, "").toUpperCase();
    if (!/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/.test(ni)) return json({ error: "That NI number doesn't look right (e.g. QQ123456C)" }, 400);
    if (!emp.niNumber || iss.code === "BAD_NI") set.niNumber = ni;
  }
  if (!Object.keys(set).length) return json({ error: "Those details are already on record. Message us to change them." }, 409);
  await db.update(employees).set({ ...set, updatedAt: new Date() }).where(eq(employees.id, emp.id));
  const u = ctx.user;
  const label = set.dateOfBirth ? "Date of birth supplied" : "NI number supplied";
  const closes = iss.clearableBy === "client" && iss.severity !== "blocker";
  await db.update(issues).set({ clientAnswer: label, clientAnswerBy: u.name, clientAnswerAt: new Date(),
    ...(closes ? { status: "accepted" as const, resolution: label, resolvedBy: `${u.name} (${u.role})`, resolvedAt: new Date() } : {}) }).where(eq(issues.id, iss.id));
  await audit(ctx, `${label} for ${iss.employeeRef}`, { clientId: run.clientId, payRunId: run.id }, { fields: Object.keys(set) });
  return json({ ok: true });
});
