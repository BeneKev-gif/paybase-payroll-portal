import { and, count, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { route, json, type Ctx } from "@/server/context";
import { clients, employees, payRuns, users } from "@/server/db/schema";
import { audit, employerPayrolls, EmployeeRow, insertMany, loadClient, openCalendarRuns } from "@/server/data";
import { hashPassword } from "@/server/password";
import { adjustmentHeadingsWithoutCode, changeLane, copyLayout, readyToGoLive, setupSteps, type ClientConfig, type SetupFacts } from "@/lib/engine";

type Client = typeof clients.$inferSelect;

async function facts(ctx: Ctx<{ id: string }>, cl: Client): Promise<{ facts: SetupFacts; proofRun: unknown }> {
  const id = cl.id;
  const proofId = cl.config.onboarding?.proofRunId ?? null;
  const [[emps], [logins], [runs]] = await Promise.all([
    ctx.db.select({ n: count() }).from(employees).where(eq(employees.clientId, id)),
    // A login for any of the employer's payrolls sees this one too.
    employerPayrolls(ctx.db, id).then((ps) => ctx.db.select({ n: count() }).from(users).where(and(inArray(users.clientId, ps.map((p) => p.id)), eq(users.role, "client")))),
    ctx.db.select({ n: count() }).from(payRuns).where(proofId ? and(eq(payRuns.clientId, id), ne(payRuns.id, proofId)) : eq(payRuns.clientId, id)),
  ]);
  let proof: SetupFacts["proof"] = null, proofRun = null;
  if (proofId) {
    const [r] = await ctx.db.select().from(payRuns).where(eq(payRuns.id, proofId));
    if (r) {
      const rec = r.reconciliation;
      proof = { uploaded: r.version > 0, compared: !!rec, people: rec?.rows.length ?? 0,
        // A pension opt-out refund is Sage adding back what the person paid in: expected, so it isn't a difference to explain.
        differences: rec ? rec.rows.filter((x) => x.statuses.some((st) => st !== "ok" && st !== "pension_refund")).length + rec.unmatchedBankPayments.length : 0,
        pensionRefunds: rec ? rec.rows.filter((x) => x.statuses.includes("pension_refund")).length : 0 };
      proofRun = { id: r.id, label: r.label, periodStart: r.periodStart, periodEnd: r.periodEnd, payDate: r.payDate, version: r.version, totals: r.totals, reconciliation: rec, sourceFileName: r.sourceFileName };
    }
  }
  return { facts: { employees: emps.n, clientLogins: logins.n, payRuns: runs.n, proof }, proofRun };
}

export const GET = route<{ id: string }>("staff", async (ctx) => {
  const cl = await loadClient(ctx, ctx.params.id);
  if (!cl) return json({ error: "Not found" }, 404);
  if (!cl.config.onboarding) return json({ onboarding: null, steps: [] });
  const f = await facts(ctx, cl);
  const steps = setupSteps(cl.config, f.facts);
  const payrolls = await employerPayrolls(ctx.db, cl.id);
  const logins = await ctx.db.select({ name: users.name, email: users.email }).from(users).where(and(inArray(users.clientId, payrolls.map((p) => p.id)), eq(users.role, "client")));
  return json({ onboarding: cl.config.onboarding, payrolls, steps, ready: readyToGoLive(steps), facts: f.facts, proofRun: f.proofRun, logins });
});

const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("tick"), step: z.string(), note: z.string().trim().max(500).optional() }),
  z.object({ action: z.literal("skip"), step: z.string(), note: z.string().trim().min(3).max(500) }),
  z.object({ action: z.literal("untick"), step: z.string() }),
  z.object({ action: z.literal("lane"), lane: z.enum(["template", "mapped", "custom"]) }),
  z.object({ action: z.literal("custom"), description: z.string().trim().max(2000).optional(), fee: z.number().min(0).max(1_000_000).optional() }),
  z.object({ action: z.literal("contact"), contactName: z.string().trim().max(120).optional(), contactEmail: z.union([z.literal(""), z.string().trim().email()]).optional() }),
  z.object({ action: z.literal("proof-run"), periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), payDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ action: z.literal("invite"), name: z.string().trim().min(1).max(120), email: z.string().trim().toLowerCase().email() }),
  z.object({ action: z.literal("go-live") }),
  z.object({ action: z.literal("copy-layout"), fromClientId: z.string() }),
  z.object({ action: z.literal("people-from-proof") }),
]);

/** Readable one-off password: no look-alike characters, about 60 bits. */
function tempPassword() {
  const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = crypto.getRandomValues(new Uint8Array(12));
  const s = [...b].map((x) => abc[x % abc.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

export const POST = route<{ id: string }>("staff", async (ctx) => {
  const cl = await loadClient(ctx, ctx.params.id);
  if (!cl) return json({ error: "Not found" }, 404);
  const ob = cl.config.onboarding;
  if (!ob) return json({ error: "This client was set up before the setup page existed, so there's nothing to set up." }, 400);
  const a = Action.parse(await ctx.req.json());
  const by = ctx.user.name;
  const at = new Date().toISOString();
  let config: ClientConfig = structuredClone(cl.config);
  const o = config.onboarding!;
  let extra: Record<string, unknown> = {};

  switch (a.action) {
    case "tick": {
      const blank = a.step === "sage-codes" ? adjustmentHeadingsWithoutCode(config) : [];
      if (blank.length) return json({ error: `Enter a Sage code for every adjustment sheet heading first: ${blank.join(", ")}.` }, 400);
      o.ticks[a.step] = { by, at, ...(a.note ? { note: a.note } : {}) };
      break;
    }
    case "skip": o.ticks[a.step] = { by, at, note: a.note, skipped: true }; break;
    case "untick": delete o.ticks[a.step]; break;
    case "lane": config = changeLane(config, a.lane); break;
    case "custom": o.custom = { ...o.custom, ...(a.description !== undefined ? { description: a.description } : {}), ...(a.fee !== undefined ? { fee: a.fee } : {}) }; break;
    case "contact": o.contactName = a.contactName || undefined; o.contactEmail = a.contactEmail || undefined; break;
    case "proof-run": {
      if (o.proofRunId) {
        // Starting again with another past payroll: the old replay goes (it was never paid or shown to the client).
        await ctx.db.delete(payRuns).where(eq(payRuns.id, o.proofRunId));
        delete o.ticks.proof;
      }
      const [run] = await ctx.db.insert(payRuns).values({ clientId: cl.id, label: "Proof run: past payroll, not paid", periodStart: a.periodStart, periodEnd: a.periodEnd, payDate: a.payDate }).returning();
      o.proofRunId = run.id;
      extra = { proofRunId: run.id };
      break;
    }
    case "invite": {
      const [taken] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.email, a.email));
      if (taken) return json({ error: "Someone already signs in with that email address." }, 409);
      const password = tempPassword();
      await ctx.db.insert(users).values({ email: a.email, name: a.name, role: "client", clientId: cl.id, passwordHash: await hashPassword(password) });
      await audit(ctx, "Client login created", { clientId: cl.id }, { email: a.email, name: a.name });
      return json({ ok: true, password });
    }
    case "copy-layout": {
      if (a.fromClientId === cl.id) return json({ error: "Choose a different client." }, 400);
      const [src] = await ctx.db.select().from(clients).where(eq(clients.id, a.fromClientId));
      if (!src) return json({ error: "That client wasn't found." }, 404);
      config = copyLayout(config, src.config);
      break;
    }
    case "people-from-proof": {
      // Everyone Sage paid in the past payroll is already on the client's payroll: add them as existing employees
      // (not new starters), so the first real payroll doesn't ask the client to set up everybody again.
      const [r] = o.proofRunId ? await ctx.db.select().from(payRuns).where(eq(payRuns.id, o.proofRunId)) : [];
      if (!r?.sageSummary?.length) return json({ error: "Compare the proof run with Sage's Payment Summary first." }, 400);
      const have = new Set((await ctx.db.select({ ref: employees.employeeRef }).from(employees).where(eq(employees.clientId, cl.id))).map((e) => e.ref));
      const fromFile = new Map((r.lines ?? []).map((l) => [l.employeeRef, l]));
      const rows: EmployeeRow[] = [];
      for (const s of r.sageSummary) {
        if (have.has(s.employeeRef)) continue;
        have.add(s.employeeRef);
        const l = fromFile.get(s.employeeRef);
        const parts = s.name.trim().split(/\s+/);
        rows.push({ clientId: cl.id, employeeRef: s.employeeRef, forename: l?.forename || parts[0] || "?", surname: l?.surname || parts.slice(1).join(" ") || "?",
          details: { inSage: "yes", addedBy: `${by} (staff), from the proof run's Sage Payment Summary` } });
      }
      await insertMany(ctx.db, employees, rows);
      extra = { added: rows.length };
      break;
    }
    case "go-live": {
      const f = await facts(ctx, cl);
      if (!readyToGoLive(setupSteps(config, f.facts))) return json({ error: "Some setup steps aren't done yet." }, 400);
      if (!config.payCalendar) return json({ error: "Enter the first pay date, so their payrolls open by themselves." }, 400);
      o.liveAt = at; o.liveBy = by;
      break;
    }
  }
  await ctx.db.update(clients).set({ config }).where(eq(clients.id, cl.id));
  if (a.action === "go-live") extra.opened = await openCalendarRuns(ctx.db, [{ id: cl.id, config }]);
  await audit(ctx, `Client setup: ${a.action}${"step" in a ? ` ${a.step}` : ""}`, { clientId: cl.id }, { ...a, ...extra });
  return json({ ok: true, ...extra });
});
