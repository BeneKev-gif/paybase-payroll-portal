import { asc, desc, eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { clients, payRuns } from "@/server/db/schema";

// ---------- Clients ----------
export const GET = route("signed-in", async (ctx) => {
  const u = ctx.user;
  const db = ctx.db;
  const rows = u.role === "staff" ? await db.select().from(clients).orderBy(asc(clients.name)) : await db.select().from(clients).where(eq(clients.id, u.clientId!));
  const runs = await db.select().from(payRuns).orderBy(desc(payRuns.payDate));
  return json(rows.map((cl) => ({ id: cl.id, name: cl.name, payFrequency: cl.config.payFrequency, latestRun: runs.find((r) => r.clientId === cl.id) ?? null })));
});
