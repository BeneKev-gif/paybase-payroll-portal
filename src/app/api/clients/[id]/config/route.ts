import { and, eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { clients } from "@/server/db/schema";
import { audit, loadClient } from "@/server/data";
import { type ClientConfig } from "@/lib/engine";

export const PUT = route<{ id: string }>("staff", async (ctx) => {
  const cl = await loadClient(ctx, ctx.params.id);
  if (!cl) return json({ error: "Not found" }, 404);
  const config = (await ctx.req.json()) as ClientConfig;
  // Setup progress is changed only through the setup page, so a mapping screen opened earlier can't undo a tick.
  if (cl.config.onboarding) config.onboarding = cl.config.onboarding; else delete config.onboarding;
  await ctx.db.update(clients).set({ config, name: config.clientName || cl.name }).where(eq(clients.id, cl.id));
  await audit(ctx, "Mapping and rules updated", { clientId: cl.id }, { before: cl.config, after: config });
  return json({ ok: true });
});
