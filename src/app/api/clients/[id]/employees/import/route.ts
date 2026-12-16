import { eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { employees } from "@/server/db/schema";
import { audit, EmployeeRow, upsertEmployees, employeeInput } from "@/server/data";

/** Bulk import from the onboarding template (already mapped in the browser). Staff only: bank details need verification. */
export const POST = route<{ id: string }>("staff", async (ctx) => {
  const clientId = ctx.params.id;
  const rows = z.array(employeeInput).parse(await ctx.req.json());
  const db = ctx.db;
  let created = 0, updated = 0;
  const existingRows = await db.select().from(employees).where(eq(employees.clientId, clientId));
  const byRef = new Map(existingRows.map((e) => [e.employeeRef, e]));
  const out: EmployeeRow[] = [];
  for (const r of rows) {
    // Only fields present in the upload are written, so a file without bank columns never clears stored bank details.
    const values = {
      ...r, clientId, updatedAt: new Date(),
      ...(r.niNumber !== undefined && { niNumber: r.niNumber?.replace(/\s/g, "").toUpperCase() || null }),
      ...(r.sortCode !== undefined && { sortCode: r.sortCode?.replace(/\D/g, "") || null, bankVerifiedBy: r.sortCode ? ctx.user.name : null }),
      ...(r.accountNumber !== undefined && { accountNumber: r.accountNumber?.replace(/\D/g, "") || null }),
    };
    const existing = byRef.get(r.employeeRef);
    out.push(existing ? { ...existing, ...values } : values);
    if (existing) updated++; else created++;
  }
  await upsertEmployees(db, out);
  await audit(ctx, "Employees imported", { clientId }, { created, updated });
  return json({ created, updated });
});
