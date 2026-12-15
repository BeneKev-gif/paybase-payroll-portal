import { and, eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { employees, payRuns, documents } from "@/server/db/schema";
import { audit, loadRun, refreshReconciliation } from "@/server/data";
import { checkBankFile, round2, parseAnyBankCsv } from "@/lib/engine";

/** Staff upload the bank file (either layout) and, if needed, override net pay and pension; the portal reconciles them. */
export const POST = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  const form = await ctx.req.formData();
  const netPay = form.get("netPay") ? round2(Number(form.get("netPay"))) : run.netPay ? Number(run.netPay) : undefined;
  const pension = form.get("pensionTotal") ? Number(form.get("pensionTotal")) : null;
  const bank = form.get("bankFile") as File | null;
  let bankCheck = run.bankCheck, matches = run.bankFileMatchesNet;
  if (bank) {
    const text = await bank.text();
    let parsed;
    try { parsed = parseAnyBankCsv(text); } catch (e) { return json({ error: (e as Error).message }, 400); }
    bankCheck = checkBankFile(parsed, { netPay, employees: run.totals?.employees });
    matches = netPay !== undefined && parsed.total === netPay;
    const key = `${run.clientId}/${run.id}/bank-${Date.now()}.csv`;
    await ctx.env.FILES.put(key, text);
    await ctx.db.insert(documents).values({ clientId: run.clientId, payRunId: run.id, name: bank.name, kind: "bank_file", storageKey: key, visibleToClient: false, uploadedBy: ctx.user.name });
  }
  const reconciliation = await refreshReconciliation(ctx, run, run.sageSummary);
  await ctx.db.update(payRuns).set({ netPay: netPay?.toFixed(2) ?? null, pensionTotal: pension?.toFixed(2) ?? run.pensionTotal, bankCheck, bankFileMatchesNet: matches, reconciliation: reconciliation ?? run.reconciliation, updatedAt: new Date() }).where(eq(payRuns.id, run.id));
  await audit(ctx, "Sage outputs recorded", { clientId: run.clientId, payRunId: run.id }, { netPay, pension, bankFile: bank?.name, bankCheck });
  return json({ bankCheck, matches, reconciliation });
});
