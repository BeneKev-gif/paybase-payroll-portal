import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { employees, issues } from "@/server/db/schema";
import { audit, loadRun } from "@/server/data";

/** Accept a warning (client or staff, with reason) or sign off a blocker (staff only, with reason). */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const body = z.object({ action: z.enum(["accept", "signoff", "reopen"]), reason: z.string().optional(), checked: z.array(z.string().max(60)).max(30).optional() }).parse(await ctx.req.json());
  const db = ctx.db;
  const [iss] = await db.select().from(issues).where(eq(issues.id, ctx.params.id));
  if (!iss) return json({ error: "Not found" }, 404);
  const run = await loadRun(ctx, iss.payRunId);
  if (!run) return json({ error: "Not found" }, 404);
  const u = ctx.user;
  if (["processing", "awaiting_client_approval", "completed"].includes(run.status)) return json({ error: "Payroll is already being processed" }, 409);
  if (body.action !== "reopen" && (!body.reason || body.reason.trim().length < 5)) return json({ error: "Please give a reason (at least a few words). It is kept in the audit trail." }, 400);
  if (body.action === "accept" && (iss.severity === "blocker" || iss.clearableBy === "bureau") && u.role !== "staff") return json({ error: "This needs the bureau to sign it off. Fix the data and re-upload, or message the bureau." }, 403);
  if (body.action === "signoff" && u.role !== "staff") return json({ error: "Only the bureau can sign off" }, 403);
  const status = body.action === "reopen" ? "open" : body.action === "accept" ? "accepted" : "signed_off";
  await db.update(issues).set({ status, resolution: body.reason ?? null, resolvedBy: body.action === "reopen" ? null : `${u.name} (${u.role})`, resolvedAt: body.action === "reopen" ? null : new Date() }).where(eq(issues.id, iss.id));
  if (status === "signed_off" && ["BANK_UNVERIFIED", "NOT_IN_MASTER"].includes(iss.code) && iss.employeeRef)
    await db.update(employees).set({ bankVerifiedBy: `${u.name}: ${body.reason}`, updatedAt: new Date() }).where(and(eq(employees.clientId, run.clientId), eq(employees.employeeRef, iss.employeeRef)));
  await audit(ctx, `Issue ${status}: ${iss.title}`, { clientId: run.clientId, payRunId: run.id }, { reason: body.reason, ...(body.checked ? { checked: body.checked } : {}) });
  return json({ ok: true });
});
