import { and, asc, eq, max } from "drizzle-orm";
import { route, json } from "@/server/context";
import { openCalendarRuns } from "@/server/data";
import { clients, payRuns, issues, messages } from "@/server/db/schema";
import { totals } from "@/lib/engine";

// ---------- Staff dashboard ----------
export const GET = route("staff", async (ctx) => {
  const db = ctx.db;
  const cls = await db.select({ id: clients.id, name: clients.name, config: clients.config }).from(clients);
  await openCalendarRuns(db, cls);
  const runs = await db.select({ id: payRuns.id, clientId: payRuns.clientId, label: payRuns.label, status: payRuns.status, payDate: payRuns.payDate, version: payRuns.version, totals: payRuns.totals }).from(payRuns).orderBy(asc(payRuns.payDate));
  const proofIds = new Set(cls.map((c) => c.config.onboarding?.proofRunId).filter(Boolean));
  const openReqs = await db.select().from(messages).where(and(eq(messages.kind, "request"), eq(messages.requestDone, false)));
  const issueCounts = await db.select({ payRunId: issues.payRunId, version: max(issues.version) }).from(issues).groupBy(issues.payRunId);
  void issueCounts;
  return json({ runs: runs.filter((r) => !proofIds.has(r.id)).map((r) => ({ ...r, clientName: cls.find((x) => x.id === r.clientId)?.name })), openRequests: openReqs.length });
});
