import { eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { employees } from "@/server/db/schema";
import { audit, EmployeeRow, upsertEmployees, sageEmployeeInput } from "@/server/data";
import { type Employee } from "@/lib/engine";

export const POST = route<{ id: string }>("staff", async (ctx) => {
  const clientId = ctx.params.id;
  const rows = z.array(sageEmployeeInput).max(5000).parse(await ctx.req.json());
  const db = ctx.db;
  let created = 0, updated = 0;
  const byRef = new Map((await db.select().from(employees).where(eq(employees.clientId, clientId))).map((e) => [e.employeeRef, e]));
  const out: EmployeeRow[] = [];
  for (const r of rows) {
    const existing = byRef.get(r.employeeRef);
    // inSage: Sage already pays them, so their bank, address and HMRC details are held there and not asked for again.
    const sageDetails = Object.fromEntries(Object.entries({ niCategory: r.niCategory, payFrequency: r.payFrequency, payMethod: r.payMethod, sageRef: r.sageRef, inSage: "yes" }).filter(([, v]) => v)) as Record<string, string>;
    const values = { dateOfBirth: r.dateOfBirth, niNumber: r.niNumber, startDate: r.startDate, updatedAt: new Date() };
    if (existing) { out.push({ ...existing, ...values, details: { ...(existing.details ?? {}), ...sageDetails } }); updated++; }
    else { out.push({ ...values, clientId, employeeRef: r.employeeRef, forename: r.forename || "?", surname: r.surname || "?", details: sageDetails }); created++; }
  }
  await upsertEmployees(db, out);
  await audit(ctx, "Employees updated from Sage Employee Details report", { clientId }, { created, updated });
  return json({ created, updated });
});
