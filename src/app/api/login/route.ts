import { eq } from "drizzle-orm";
import { z } from "zod";
import { route, json } from "@/server/context";
import { startSession, verifyPassword, type SessionUser } from "@/server/auth";
import { users } from "@/server/db/schema";
import { employerPayrolls } from "@/server/data";

export const POST = route("public", async (ctx) => {
  const body = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(await ctx.req.json());
  if (!body.success) return json({ error: "Enter your email and password" }, 400);
  const [u] = await ctx.db.select().from(users).where(eq(users.email, body.data.email.toLowerCase()));
  if (!u || !(await verifyPassword(body.data.password, u.passwordHash))) return json({ error: "Email or password is wrong" }, 401);
  const payrolls = u.role === "client" && u.clientId ? await employerPayrolls(ctx.db, u.clientId, true) : [];
  const session: SessionUser = { id: u.id, name: u.name, email: u.email, role: u.role, clientId: u.clientId,
    ...(payrolls.length > 1 ? { payrolls: payrolls.map((p) => ({ id: p.id, name: p.payrollName ?? p.name })) } : {}) };
  await startSession(ctx.sessionSecret, session, ctx.req.nextUrl.protocol === "https:");
  return json(session);
});
