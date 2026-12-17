import { eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { startSession, type SessionUser } from "@/server/auth";
import { users } from "@/server/db/schema";
import { employerPayrolls } from "@/server/data";

/** A client login moves to another payroll of the same employer. Checked against the database, not the session. */
export const POST = route("signed-in", async (ctx) => {
  if (ctx.user.role !== "client") return json({ error: "Clients only" }, 403);
  const { clientId } = z.object({ clientId: z.string() }).parse(await ctx.req.json());
  const [u] = await ctx.db.select().from(users).where(eq(users.id, ctx.user.id));
  if (!u?.clientId) return json({ error: "Not found" }, 404);
  const payrolls = await employerPayrolls(ctx.db, u.clientId, true);
  if (!payrolls.some((p) => p.id === clientId)) return json({ error: "Not found" }, 404);
  const session: SessionUser = { id: u.id, name: u.name, email: u.email, role: u.role, clientId,
    ...(payrolls.length > 1 ? { payrolls: payrolls.map((p) => ({ id: p.id, name: p.payrollName ?? p.name })) } : {}) };
  await startSession(ctx.sessionSecret, session, ctx.req.nextUrl.protocol === "https:");
  return json(session);
});
