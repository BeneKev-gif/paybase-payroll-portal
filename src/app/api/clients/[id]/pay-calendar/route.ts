import { eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { clients } from "@/server/db/schema";
import { audit, loadClient, openCalendarRuns } from "@/server/data";
import { calendarProblem, upcomingPeriods, type PayCalendar } from "@/lib/engine";

const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Body = z.union([
  z.object({ firstPeriodStart: iso, firstPeriodEnd: iso, firstPayDate: iso }),
  z.object({ clear: z.literal(true) }),
]);

/**
 * Sets (or clears) a payroll's pay calendar. Payrolls already open stay as they are; from then on the next
 * payroll opens by itself. For a client still being set up nothing opens until Go live.
 */
export const PUT = route<{ id: string }>("staff", async (ctx) => {
  const cl = await loadClient(ctx, ctx.params.id);
  if (!cl) return json({ error: "Not found" }, 404);
  const b = Body.parse(await ctx.req.json());
  const config = { ...cl.config };
  if ("clear" in b) delete config.payCalendar;
  else {
    const problem = calendarProblem(config.payFrequency, b);
    if (problem) return json({ error: problem }, 400);
    config.payCalendar = { ...b, setAt: new Date().toISOString(), setBy: ctx.user.name } satisfies PayCalendar;
  }
  await ctx.db.update(clients).set({ config }).where(eq(clients.id, cl.id));
  await audit(ctx, "clear" in b ? "Pay calendar cleared" : "Pay calendar set", { clientId: cl.id }, b);
  const opened = await openCalendarRuns(ctx.db, [{ id: cl.id, config }]);
  return json({ ok: true, opened, next: config.payCalendar ? upcomingPeriods(config.payFrequency, config.payCalendar, new Date().toISOString().slice(0, 10)) : [] });
});
