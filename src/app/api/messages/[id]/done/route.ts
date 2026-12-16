import { eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { canAccessClient } from "@/server/auth";
import { messages } from "@/server/db/schema";
import { audit } from "@/server/data";

export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const [m] = await ctx.db.select().from(messages).where(eq(messages.id, ctx.params.id));
  if (!m || !canAccessClient(ctx.user, m.clientId)) return json({ error: "Not found" }, 404);
  await ctx.db.update(messages).set({ requestDone: true }).where(eq(messages.id, m.id));
  await audit(ctx, `Request marked done: ${m.body.slice(0, 80)}`, { clientId: m.clientId, payRunId: m.payRunId });
  return json({ ok: true });
});
