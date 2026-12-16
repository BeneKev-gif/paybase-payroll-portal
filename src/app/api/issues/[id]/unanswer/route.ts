import { eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { issues } from "@/server/db/schema";
import { audit, loadRun } from "@/server/data";

export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const db = ctx.db;
  const [iss] = await db.select().from(issues).where(eq(issues.id, ctx.params.id));
  if (!iss) return json({ error: "Not found" }, 404);
  const run = await loadRun(ctx, iss.payRunId);
  if (!run || !["client_fixing", "bureau_review"].includes(run.status)) return json({ error: "Not found" }, 404);
  if (iss.status === "signed_off") return json({ error: "Already signed off by the bureau" }, 409);
  await db.update(issues).set({ clientAnswer: null, clientAnswerBy: null, clientAnswerAt: null, status: "open", resolution: null, resolvedBy: null, resolvedAt: null }).where(eq(issues.id, iss.id));
  await audit(ctx, `Answer undone: ${iss.title}`, { clientId: run.clientId, payRunId: run.id });
  return json({ ok: true });
});
