import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { payRuns } from "@/server/db/schema";
import { audit, defaultDeadlines, loadClient, openCalendarRuns } from "@/server/data";
import { totals } from "@/lib/engine";

// ---------- Pay runs ----------
export const GET = route<{ id: string }>("signed-in", async (ctx) => {
  const cl = await loadClient(ctx, ctx.params.id);
  if (!cl) return json({ error: "Not found" }, 404);
  await openCalendarRuns(ctx.db, [cl]);
  const proofId = cl.config.onboarding?.proofRunId;
  const rows = await ctx.db.select({ id: payRuns.id, label: payRuns.label, status: payRuns.status, payDate: payRuns.payDate, periodStart: payRuns.periodStart, periodEnd: payRuns.periodEnd, totals: payRuns.totals, netPay: payRuns.netPay, dataDueAt: payRuns.dataDueAt, approveBy: payRuns.approveBy, clientApprovedAt: payRuns.clientApprovedAt })
    .from(payRuns).where(eq(payRuns.clientId, ctx.params.id)).orderBy(desc(payRuns.payDate));
  // The setup proof run is a past payroll replayed by staff: the client never sees it. Staff see it marked.
  return json(rows.filter((r) => ctx.user.role === "staff" || r.id !== proofId).map((r) => (r.id === proofId ? { ...r, proof: true } : r)));
});

export const POST = route<{ id: string }>("staff", async (ctx) => {
  const cl = await loadClient(ctx, ctx.params.id);
  if (!cl) return json({ error: "Not found" }, 404);
  const body = z.object({ label: z.string().min(1), periodStart: z.string(), periodEnd: z.string(), payDate: z.string(), dataDueAt: z.string().optional(), approveBy: z.string().optional() }).parse(await ctx.req.json());
  const [run] = await ctx.db.insert(payRuns).values({ ...body, clientId: ctx.params.id, ...defaultDeadlines(body.payDate, body.dataDueAt, body.approveBy, cl.config.payCalendar?.approveWorkingDays) }).returning();
  await audit(ctx, "Pay run created", { clientId: run.clientId, payRunId: run.id }, body);
  return json(run);
});
