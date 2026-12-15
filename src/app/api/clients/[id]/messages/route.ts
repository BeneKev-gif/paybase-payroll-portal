import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { canAccessClient } from "@/server/auth";
import { messages } from "@/server/db/schema";

// ---------- Messages and requests ----------
export const GET = route<{ id: string }>("signed-in", async (ctx) => {
  if (!canAccessClient(ctx.user, ctx.params.id)) return json({ error: "Not found" }, 404);
  const runId = ctx.req.nextUrl.searchParams.get("runId");
  const where = runId ? and(eq(messages.clientId, ctx.params.id), eq(messages.payRunId, runId)) : eq(messages.clientId, ctx.params.id);
  return json(await ctx.db.select().from(messages).where(where).orderBy(asc(messages.createdAt)));
});

export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const u = ctx.user;
  if (!canAccessClient(u, ctx.params.id)) return json({ error: "Not found" }, 404);
  const body = z.object({ body: z.string().min(1).max(5000), payRunId: z.string().uuid().nullable().optional(), kind: z.enum(["message", "request"]).default("message") }).parse(await ctx.req.json());
  if (body.kind === "request" && u.role !== "staff") return json({ error: "Only the bureau can raise requests" }, 403);
  const [m] = await ctx.db.insert(messages).values({ clientId: ctx.params.id, payRunId: body.payRunId ?? null, authorName: u.name, authorRole: u.role, kind: body.kind, body: body.body }).returning();
  return json(m);
});
