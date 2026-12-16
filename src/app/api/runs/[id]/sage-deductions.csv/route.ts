import { eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { clients, employees } from "@/server/db/schema";
import { audit, loadRun, toEngineEmployee } from "@/server/data";
import { buildSageLines, missingSageRefs, round2, sageCsv } from "@/lib/engine";

/** Staff: the Sage deductions import (adjustment-sheet deductions), separate because Sage numbers deductions apart from payments. */
export const GET = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run || !run.lines) return json({ error: "Not found" }, 404);
  if (!["approved_for_processing", "processing", "awaiting_client_approval", "completed"].includes(run.status)) return json({ error: "Approve the payroll before producing the Sage file" }, 409);
  const [cl] = await ctx.db.select().from(clients).where(eq(clients.id, run.clientId));
  const emps = (await ctx.db.select().from(employees).where(eq(employees.clientId, run.clientId))).map(toEngineEmployee);
  const all = buildSageLines(run.lines, cl.config, emps);
  const noRef = missingSageRefs(all);
  if (noRef.length) return json({ error: `${noRef.length} people have no Sage employee reference. Load the Sage employee report on People, then try again.` }, 409);
  const ded = all.filter((l) => l.deduction);
  if (!ded.length) return json({ error: "No deductions in this payroll" }, 404);
  await audit(ctx, "Sage deductions import file downloaded", { clientId: run.clientId, payRunId: run.id }, { lines: ded.length, total: round2(ded.reduce((a, l) => a + l.rate, 0)) });
  const name = `${cl.name}_${run.label}_SAGE_DEDUCTIONS.csv`.toUpperCase().replace(/[^A-Z0-9._-]+/g, "_");
  return new Response(sageCsv(ded, { poundSign: cl.config.sageRateWithPoundSign }).replace("Payment Reference", "Deduction Reference"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` } });
});
