import { asc } from "drizzle-orm";
import { route, json } from "@/server/context";
import { clients } from "@/server/db/schema";
import { DEMO_CLIENT_ID } from "@/server/data";

/** Staff: every client's saved file layout, to start a new client from one that sends the same file. */
export const GET = route("staff", async (ctx) => {
  const rows = await ctx.db.select({ id: clients.id, name: clients.name, config: clients.config, createdAt: clients.createdAt }).from(clients).orderBy(asc(clients.name));
  return json(rows.filter((r) => r.config.mapping?.columns?.employeeRef && r.id !== DEMO_CLIENT_ID).map((r) => ({
    id: r.id, name: r.name, payFrequency: r.config.payFrequency, lane: r.config.onboarding?.lane ?? null, mapping: r.config.mapping, since: r.createdAt,
  })));
});
