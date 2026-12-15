import { and, eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { employees, issues } from "@/server/db/schema";
import { audit, loadRun, maskEmployee } from "@/server/data";

/** Staff: everything needed to check a new starter before signing off, including full bank details and their checklist PDF. */
export const GET = route<{ id: string }>("staff", async (ctx) => {
  const db = ctx.db;
  const [iss] = await db.select().from(issues).where(eq(issues.id, ctx.params.id));
  if (!iss || !iss.employeeRef) return json({ error: "Not found" }, 404);
  const run = await loadRun(ctx, iss.payRunId);
  if (!run) return json({ error: "Not found" }, 404);
  const [emp] = await db.select().from(employees).where(and(eq(employees.clientId, run.clientId), eq(employees.employeeRef, iss.employeeRef)));
  if (!emp) return json({ employee: null });
  await audit(ctx, `Starter details opened for checking: ${iss.employeeRef}`, { clientId: run.clientId, payRunId: run.id });
  return json({ employee: maskEmployee(emp, true), documentId: (emp.details as Record<string, string> | null)?.starterChecklistDoc ?? null });
});
