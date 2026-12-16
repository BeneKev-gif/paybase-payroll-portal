import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { employees, payRuns } from "@/server/db/schema";
import { audit, loadRun, refreshReconciliation, summaryRow } from "@/server/data";
import { round2 } from "@/lib/engine";

export const POST = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  if (!run.lines) return json({ error: "Upload and approve the client's data first" }, 400);
  const body = z.object({ rows: z.array(summaryRow).min(1).max(5000), fileName: z.string().max(200).optional() }).parse(await ctx.req.json());
  const summary = body.rows;
  const net = round2(summary.reduce((a, r) => a + r.net, 0));
  const pension = round2(summary.reduce((a, r) => a + r.employeePension + (r.employerPension ?? 0), 0));
  const reconciliation = await refreshReconciliation(ctx, run, summary);
  let bankCheck = run.bankCheck, matches = run.bankFileMatchesNet;
  if (reconciliation?.totals.bankTotal !== null && reconciliation?.totals.bankTotal !== undefined) matches = reconciliation.totals.bankTotal === net;
  await ctx.db.update(payRuns).set({ sageSummary: summary, reconciliation, netPay: net.toFixed(2), pensionTotal: pension.toFixed(2), bankCheck, bankFileMatchesNet: matches, updatedAt: new Date() }).where(eq(payRuns.id, run.id));
  const problems = reconciliation?.rows.filter((r) => r.statuses[0] !== "ok").length ?? 0;
  await audit(ctx, "Sage payment summary uploaded", { clientId: run.clientId, payRunId: run.id }, { file: body.fileName, employees: summary.length, net, pension, problems });
  return json({ reconciliation, netPay: net, pensionTotal: pension });
});
