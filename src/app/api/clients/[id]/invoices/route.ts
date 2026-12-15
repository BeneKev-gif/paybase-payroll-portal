import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { canAccessClient } from "@/server/auth";
import { invoices } from "@/server/db/schema";
import { audit } from "@/server/data";

// ---------- Invoices (raised in the accounting system; the portal shows them and links to payment) ----------
export const GET = route<{ id: string }>("signed-in", async (ctx) => {
  if (!canAccessClient(ctx.user, ctx.params.id)) return json({ error: "Not found" }, 404);
  return json(await ctx.db.select().from(invoices).where(eq(invoices.clientId, ctx.params.id)).orderBy(desc(invoices.createdAt)));
});

export const POST = route<{ id: string }>("staff", async (ctx) => {
  const body = z.object({ reference: z.string().min(1), description: z.string().min(1), amount: z.number().positive(), dueDate: z.string(), payRunId: z.string().uuid().nullable().optional(), paymentUrl: z.string().url().nullable().optional() }).parse(await ctx.req.json());
  const [inv] = await ctx.db.insert(invoices).values({ ...body, amount: body.amount.toFixed(2), clientId: ctx.params.id }).returning();
  await audit(ctx, `Invoice ${body.reference} added`, { clientId: inv.clientId, payRunId: inv.payRunId }, body);
  return json(inv);
});
