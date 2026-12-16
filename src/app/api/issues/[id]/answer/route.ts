import { eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { issues } from "@/server/db/schema";
import { audit, loadRun } from "@/server/data";
import { answersFor } from "@/lib/engine";

/** Client (or staff) picks a set answer for a flagged item. Client-clearable items close; bureau items keep waiting for sign-off. */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const body = z.object({ answer: z.string().min(1).max(200) }).parse(await ctx.req.json());
  const db = ctx.db;
  const [iss] = await db.select().from(issues).where(eq(issues.id, ctx.params.id));
  if (!iss) return json({ error: "Not found" }, 404);
  const run = await loadRun(ctx, iss.payRunId);
  if (!run) return json({ error: "Not found" }, 404);
  if (!["client_fixing", "bureau_review"].includes(run.status)) return json({ error: "This payroll is already being processed. Message us to change it." }, 409);
  const allowed = answersFor(iss.code, iss.clearableBy).filter((a) => a.effect === "answer").map((a) => a.label);
  if (!allowed.includes(body.answer)) return json({ error: "That answer isn't available for this item" }, 400);
  const u = ctx.user;
  const closes = iss.clearableBy === "client" && iss.severity !== "blocker";
  await db.update(issues).set({
    clientAnswer: body.answer, clientAnswerBy: u.name, clientAnswerAt: new Date(),
    ...(closes ? { status: "accepted" as const, resolution: body.answer, resolvedBy: `${u.name} (${u.role})`, resolvedAt: new Date() } : {}),
  }).where(eq(issues.id, iss.id));
  await audit(ctx, `Answered: ${iss.title}`, { clientId: run.clientId, payRunId: run.id }, { answer: body.answer });
  return json({ ok: true, closed: closes });
});
