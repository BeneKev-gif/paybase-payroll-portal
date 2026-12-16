import { eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { clients, employees } from "@/server/db/schema";
import { audit, EmployeeRow, upsertEmployees, loadRun, setStatus } from "@/server/data";
import { round2 } from "@/lib/engine";

export const POST = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  // Roll holiday balances forward: + accrued this period, - hours taken. Recorded in the audit trail.
  const [cl] = await ctx.db.select().from(clients).where(eq(clients.id, run.clientId));
  const hol = cl.config.holidayRule;
  if (hol.type === "accrual" && run.lines) {
    const byRef = new Map<string, { worked: number; taken: number }>();
    for (const l of run.lines) { const v = byRef.get(l.employeeRef) ?? { worked: 0, taken: 0 }; v.worked += l.basicHours + l.overtimeHours; v.taken += l.holidayHours; byRef.set(l.employeeRef, v); }
    const changes: Record<string, { from: number | null; to: number }> = {};
    const emps = new Map((await ctx.db.select().from(employees).where(eq(employees.clientId, run.clientId))).map((e) => [e.employeeRef, e]));
    const out: EmployeeRow[] = [];
    for (const [ref, v] of byRef) {
      const e = emps.get(ref);
      if (!e) continue;
      const to = round2((e.holidayBalanceHours ?? 0) + (v.worked * hol.percent) / 100 - v.taken);
      changes[ref] = { from: e.holidayBalanceHours, to };
      out.push({ ...e, holidayBalanceHours: to, updatedAt: new Date() });
    }
    await upsertEmployees(ctx.db, out);
    await audit(ctx, "Holiday balances updated", { clientId: run.clientId, payRunId: run.id }, changes);
  }
  await setStatus(ctx, run, "completed");
  return json({ ok: true });
});
