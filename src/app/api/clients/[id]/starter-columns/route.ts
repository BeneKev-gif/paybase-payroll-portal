import { eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { clients } from "@/server/db/schema";
import { loadClient } from "@/server/data";

/** Remember which columns a client's new-starter spreadsheet uses. Clients may change only this part of their settings. */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const cl = await loadClient(ctx, ctx.params.id);
  if (!cl) return json({ error: "Not found" }, 404);
  const { columns, kind } = z.object({ columns: z.record(z.string().max(40), z.string().max(120)), kind: z.enum(["starterSheet", "payrollFile"]).optional() }).parse(await ctx.req.json());
  const key = kind === "payrollFile" ? "payrollFileStarterColumns" : "starterColumns";
  await ctx.db.update(clients).set({ config: { ...(cl.config as object), [key]: columns } as unknown as typeof cl.config }).where(eq(clients.id, cl.id));
  return json({ ok: true });
});
