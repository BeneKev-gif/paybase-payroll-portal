import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { documents } from "@/server/db/schema";
import { audit, loadRun, setStatus } from "@/server/data";

export const POST = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  if (!["approved_for_processing", "processing"].includes(run.status)) return json({ error: "This payroll isn't at the Sage stage" }, 409);
  const body = z.object({ force: z.boolean().optional(), reason: z.string().optional() }).parse(await ctx.req.json().catch(() => ({})));
  // Don't let the client approve figures that don't tie to Sage, unless a named person records why.
  // A bank file with errors (lost leading zeros, wrong total) may be rejected or pay the wrong account: same rule.
  const bankErrors = (run.bankCheck ?? []).filter((b) => b.level === "error");
  if (!run.reconciliation?.ok || bankErrors.length) {
    if (!body.force || !body.reason || body.reason.trim().length < 5) return json({ error: !run.reconciliation ? "Drop in Sage's reports first" : !run.reconciliation.ok ? "Sage doesn't match what the client approved yet" : "The bank file has problems to fix first" }, 409);
    await audit(ctx, "Sent for approval without a clean reconciliation", { clientId: run.clientId, payRunId: run.id }, { reason: body.reason, bankErrors });
  }
  await ctx.db.update(documents).set({ visibleToClient: true }).where(and(eq(documents.payRunId, run.id), eq(documents.kind, "report")));
  await setStatus(ctx, run, "awaiting_client_approval");
  return json({ ok: true });
});
