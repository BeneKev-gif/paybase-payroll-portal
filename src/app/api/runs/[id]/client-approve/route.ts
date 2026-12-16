import { eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { payRuns } from "@/server/db/schema";
import { audit, loadRun } from "@/server/data";

export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  if (run.status !== "awaiting_client_approval") return json({ error: "Nothing to approve" }, 409);
  await ctx.db.update(payRuns).set({ clientApprovedBy: ctx.user.name, clientApprovedAt: new Date() }).where(eq(payRuns.id, run.id));
  await audit(ctx, "Client approved payroll reports", { clientId: run.clientId, payRunId: run.id });
  return json({ ok: true });
});
