import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { clients } from "@/server/db/schema";
import { audit, loadClient } from "@/server/data";
import { type ClientConfig } from "@/lib/engine";

/**
 * The client matches the columns in their own hours spreadsheet. Only the column matches change: site rules, Sage
 * payment codes and pay rules stay with the bureau. Audited, so staff can see what was changed and by whom.
 */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const cl = await loadClient(ctx, ctx.params.id);
  if (!cl) return json({ error: "Not found" }, 404);
  const { columns } = z.object({ columns: z.record(z.string().max(40), z.string().max(200)) }).parse(await ctx.req.json());
  if (!columns.employeeRef) return json({ error: "Choose the column with the employee number" }, 400);
  const config = cl.config as ClientConfig;
  const next = { ...config, mapping: { ...config.mapping, columns: columns as ClientConfig["mapping"]["columns"] } };
  await ctx.db.update(clients).set({ config: next }).where(eq(clients.id, cl.id));
  await audit(ctx, `Hours spreadsheet columns matched by ${ctx.user.role}`, { clientId: cl.id }, { before: config.mapping.columns, after: columns });
  return json({ ok: true });
});
