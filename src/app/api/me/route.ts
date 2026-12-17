import { route, json } from "@/server/context";
import { employerPayrolls } from "@/server/data";

/** Who is signed in. For a client login, the employer's payrolls are re-read so one added since sign-in shows up. */
export const GET = route("signed-in", async (ctx) => {
  const u = ctx.user;
  if (u.role !== "client" || !u.clientId) return json(u);
  const payrolls = await employerPayrolls(ctx.db, u.clientId, true);
  return json({ ...u, payrolls: payrolls.length > 1 ? payrolls.map((p) => ({ id: p.id, name: p.payrollName ?? p.name })) : undefined });
});
