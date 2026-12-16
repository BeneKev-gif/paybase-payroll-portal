import { eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { invoices } from "@/server/db/schema";

export const POST = route<{ id: string }>("staff", async (ctx) => {
  const { status } = z.object({ status: z.enum(["unpaid", "paid", "void"]) }).parse(await ctx.req.json());
  await ctx.db.update(invoices).set({ status }).where(eq(invoices.id, ctx.params.id));
  return json({ ok: true });
});
