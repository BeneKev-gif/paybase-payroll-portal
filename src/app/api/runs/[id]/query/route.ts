import { and } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { messages } from "@/server/db/schema";
import { audit, loadRun } from "@/server/data";

/** Client: "Something's not right" on the reports. Goes to the run's message thread and the staff work queue. */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  const { body } = z.object({ body: z.string().min(3).max(5000) }).parse(await ctx.req.json());
  const u = ctx.user;
  await ctx.db.insert(messages).values({ clientId: run.clientId, payRunId: run.id, authorName: u.name, authorRole: u.role, kind: "message", body });
  await audit(ctx, "Client queried the payroll reports", { clientId: run.clientId, payRunId: run.id });
  return json({ ok: true });
});
