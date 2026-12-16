import { inArray } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { issues } from "@/server/db/schema";
import { audit, loadRun, currentIssues, MISSING_DETAIL_CODES } from "@/server/data";

export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const { codes } = z.object({ codes: z.array(z.enum(MISSING_DETAIL_CODES as [string, ...string[]])).min(1) }).parse(await ctx.req.json());
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  if (!["client_fixing", "bureau_review"].includes(run.status)) return json({ error: "This payroll is already being processed. Message us to change it." }, 409);
  const db = ctx.db;
  const open = (await currentIssues(ctx, run)).filter((i: any) => codes.includes(i.code) && i.status === "open" && i.clearableBy === "client" && i.severity !== "blocker");
  const u = ctx.user;
  const answer = "Accepted as it is for this payroll: details to follow on People";
  for (let k = 0; k < open.length; k += 90)
    await db.update(issues).set({ clientAnswer: answer, clientAnswerBy: u.name, clientAnswerAt: new Date(), status: "accepted", resolution: answer, resolvedBy: `${u.name} (${u.role})`, resolvedAt: new Date() })
      .where(inArray(issues.id, open.slice(k, k + 90).map((i: any) => i.id)));
  await audit(ctx, `${open.length} missing details accepted as they are for this payroll`, { clientId: run.clientId, payRunId: run.id }, { codes, count: open.length });
  return json({ ok: true, accepted: open.length });
});
