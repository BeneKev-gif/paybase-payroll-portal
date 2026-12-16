import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { clients, payRuns } from "@/server/db/schema";
import { audit } from "@/server/data";
import { newClientConfig } from "@/lib/engine";

// ---------- Clients ----------
export const GET = route("signed-in", async (ctx) => {
  const u = ctx.user;
  const db = ctx.db;
  const rows = u.role === "staff" ? await db.select().from(clients).orderBy(asc(clients.name)) : await db.select().from(clients).where(eq(clients.id, u.clientId!));
  const runs = await db.select().from(payRuns).orderBy(desc(payRuns.payDate));
  const proofIds = new Set(rows.map((cl) => cl.config.onboarding?.proofRunId).filter(Boolean));
  return json(rows.map((cl) => ({ id: cl.id, name: cl.name, payFrequency: cl.config.payFrequency,
    setup: u.role === "staff" && cl.config.onboarding && !cl.config.onboarding.liveAt ? { lane: cl.config.onboarding.lane } : null,
    latestRun: runs.find((r) => r.clientId === cl.id && !proofIds.has(r.id)) ?? null })));
});

/** Staff start setting up a new client. Everything after this happens on the client's Setup page. */
export const POST = route("staff", async (ctx) => {
  const body = z.object({
    name: z.string().trim().min(1).max(120),
    payFrequency: z.enum(["weekly", "fortnightly", "four-weekly", "monthly"]),
    lane: z.enum(["template", "mapped", "custom"]),
    contactName: z.string().trim().max(120).optional(),
    contactEmail: z.union([z.literal(""), z.string().trim().email()]).optional(),
  }).parse(await ctx.req.json());
  const config = newClientConfig({ ...body, by: ctx.user.name });
  const [cl] = await ctx.db.insert(clients).values({ name: body.name, config, contactEmail: body.contactEmail || null }).returning();
  await audit(ctx, "Client setup started", { clientId: cl.id }, { lane: body.lane, payFrequency: body.payFrequency });
  return json({ id: cl.id });
});
