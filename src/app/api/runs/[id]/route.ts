import { desc, eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { clients, issues, documents, auditLog } from "@/server/db/schema";
import { audit, loadRun, currentIssues, compareWithPrevious } from "@/server/data";

export const GET = route<{ id: string }>("signed-in", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  const db = ctx.db;
  const [cl] = await db.select().from(clients).where(eq(clients.id, run.clientId));
  const iss = await currentIssues(ctx, run);
  const docs = await db.select().from(documents).where(eq(documents.payRunId, run.id)).orderBy(desc(documents.createdAt));
  const isStaff = ctx.user.role === "staff";
  const log = await db.select().from(auditLog).where(eq(auditLog.payRunId, run.id)).orderBy(desc(auditLog.at)).limit(100);
  return json({
    run: { ...run, lines: undefined }, client: { id: cl.id, name: cl.name, config: cl.config }, issues: iss,
    documents: docs.filter((d) => isStaff || d.visibleToClient), audit: log,
    lineCount: run.lines?.length ?? 0,
    comparison: await compareWithPrevious(ctx, run),
  });
});
