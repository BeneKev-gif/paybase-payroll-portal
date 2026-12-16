import { and, eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { documents } from "@/server/db/schema";
import { audit, loadRun, setStatus } from "@/server/data";

// Staff take a payroll back from the client before they approve it, e.g. to add or replace Sage's reports.
export const POST = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  if (run.status !== "awaiting_client_approval" || run.clientApprovedAt) return json({ error: "Only a payroll the client hasn't approved yet can be taken back" }, 409);
  await ctx.db.update(documents).set({ visibleToClient: false }).where(and(eq(documents.payRunId, run.id), eq(documents.kind, "report")));
  await setStatus(ctx, run, "processing");
  await audit(ctx, "Taken back from the client to change Sage reports", { clientId: run.clientId, payRunId: run.id });
  return json({ ok: true });
});
