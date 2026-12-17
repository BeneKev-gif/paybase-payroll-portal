import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { clients, payRuns } from "@/server/db/schema";
import { audit, openCalendarRuns } from "@/server/data";
import { copyLayout, newClientConfig } from "@/lib/engine";

// ---------- Clients ----------
export const GET = route("signed-in", async (ctx) => {
  const u = ctx.user;
  const db = ctx.db;
  const rows = u.role === "staff" ? await db.select().from(clients).orderBy(asc(clients.name)) : await db.select().from(clients).where(eq(clients.id, u.clientId!));
  await openCalendarRuns(db, rows);
  const runs = await db.select().from(payRuns).orderBy(desc(payRuns.payDate));
  const proofIds = new Set(rows.map((cl) => cl.config.onboarding?.proofRunId).filter(Boolean));
  const key = (cl: (typeof rows)[number]) => `${cl.config.employer?.name ?? cl.name}|${cl.name}`.toLowerCase();
  rows.sort((a, b) => key(a).localeCompare(key(b)));
  return json(rows.map((cl) => ({ id: cl.id, name: cl.name, payFrequency: cl.config.payFrequency, employer: cl.config.employer ?? null, payrollName: cl.config.payrollName ?? null,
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
    /** Their file matches another client's: start from a copy of that client's layout. */
    layoutFrom: z.string().optional(),
    /** Another payroll for an employer we already have: any one of that employer's existing payrolls. */
    employerOf: z.string().optional(),
    /** This payroll's name within the employer, e.g. "Weekly staff". Needed when the employer has more than one. */
    payrollName: z.string().trim().max(60).optional(),
  }).parse(await ctx.req.json());
  let employer: { id: string; name: string } | undefined;
  if (body.employerOf) {
    const [sib] = await ctx.db.select().from(clients).where(eq(clients.id, body.employerOf));
    if (!sib) return json({ error: "That employer wasn't found." }, 400);
    if (!body.payrollName) return json({ error: "Give this payroll a name, for example Weekly staff, so the client can tell their payrolls apart." }, 400);
    employer = sib.config.employer;
    if (!employer) {
      // The employer's first payroll becomes part of a group now that it has a second one.
      employer = { id: crypto.randomUUID(), name: sib.name };
      await ctx.db.update(clients).set({ config: { ...sib.config, employer } }).where(eq(clients.id, sib.id));
    }
    body.name = `${employer.name} – ${body.payrollName}`;
  } else if (body.payrollName) {
    employer = { id: crypto.randomUUID(), name: body.name };
    body.name = `${body.name} – ${body.payrollName}`;
  }
  const same = (await ctx.db.select({ name: clients.name }).from(clients)).some((c) => c.name.trim().toLowerCase() === body.name.toLowerCase());
  if (same) return json({ error: `There's already a client called ${body.name}. Open that one, or use a different name.` }, 409);
  let config = newClientConfig({ ...body, by: ctx.user.name });
  if (body.layoutFrom && body.lane !== "template") {
    const [src] = await ctx.db.select().from(clients).where(eq(clients.id, body.layoutFrom));
    if (!src) return json({ error: "The client to copy the layout from wasn't found." }, 400);
    config = copyLayout(config, src.config);
  }
  if (employer) config = { ...config, employer, payrollName: body.payrollName };
  const [cl] = await ctx.db.insert(clients).values({ name: body.name, config, contactEmail: body.contactEmail || null }).returning();
  await audit(ctx, "Client setup started", { clientId: cl.id }, { lane: body.lane, payFrequency: body.payFrequency, employer: employer?.name ?? null, layoutFrom: config.onboarding?.layoutFrom ?? null });
  return json({ id: cl.id });
});
