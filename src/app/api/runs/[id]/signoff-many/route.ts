import { inArray } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { issues } from "@/server/db/schema";
import { audit, loadRun, currentIssues, NO_BULK_SIGNOFF } from "@/server/data";

export const POST = route<{ id: string }>("staff", async (ctx) => {
  const { ids, reason } = z.object({ ids: z.array(z.string()).min(1).max(2000), reason: z.string().trim().min(5).max(500) }).parse(await ctx.req.json());
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  if (["processing", "awaiting_client_approval", "completed"].includes(run.status)) return json({ error: "Payroll is already being processed" }, 409);
  const want = new Set(ids);
  const list = (await currentIssues(ctx, run)).filter((i: any) => want.has(i.id) && i.status === "open" && !NO_BULK_SIGNOFF.includes(i.code));
  const u = ctx.user;
  for (let k = 0; k < list.length; k += 90)
    await ctx.db.update(issues).set({ status: "signed_off", resolution: reason, resolvedBy: `${u.name} (${u.role})`, resolvedAt: new Date() })
      .where(inArray(issues.id, list.slice(k, k + 90).map((i: any) => i.id)));
  await audit(ctx, `${list.length} items signed off together: ${[...new Set(list.map((i: any) => i.code))].join(", ")}`, { clientId: run.clientId, payRunId: run.id }, { reason, refs: list.map((i: any) => i.employeeRef) });
  return json({ ok: true, signedOff: list.length });
});
