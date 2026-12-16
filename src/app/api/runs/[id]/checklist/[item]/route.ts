import { eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { payRuns } from "@/server/db/schema";
import { audit, loadRun } from "@/server/data";
import { CHECKLIST_V6 } from "@/lib/engine";

export const POST = route<{ id: string; item: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  const item = CHECKLIST_V6.find((i) => i.id === ctx.params.item);
  if (!run || !item) return json({ error: "Not found" }, 404);
  if (item.mode !== "manual") return json({ error: "This step is checked automatically by the portal" }, 400);
  const { done, note } = z.object({ done: z.boolean(), note: z.string().optional() }).parse(await ctx.req.json());
  const manual = { ...run.checklistManual };
  if (done) manual[item.id] = { by: ctx.user.name, at: new Date().toISOString().slice(0, 16).replace("T", " "), note };
  else delete manual[item.id];
  await ctx.db.update(payRuns).set({ checklistManual: manual }).where(eq(payRuns.id, run.id));
  await audit(ctx, `Checklist: ${done ? "ticked" : "unticked"} "${item.text}"`, { clientId: run.clientId, payRunId: run.id }, { note });
  return json({ ok: true });
});
