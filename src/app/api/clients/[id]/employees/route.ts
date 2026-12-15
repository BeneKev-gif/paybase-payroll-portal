import { asc, eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { canAccessClient } from "@/server/auth";
import { employees } from "@/server/db/schema";
import { maskEmployee } from "@/server/data";

// ---------- Employees ----------
export const GET = route<{ id: string }>("signed-in", async (ctx) => {
  if (!canAccessClient(ctx.user, ctx.params.id)) return json({ error: "Not found" }, 404);
  const rows = await ctx.db.select().from(employees).where(eq(employees.clientId, ctx.params.id)).orderBy(asc(employees.surname));
  return json(rows.map((e) => maskEmployee(e)));
});
