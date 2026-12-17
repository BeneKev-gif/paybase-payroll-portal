import { and, asc } from "drizzle-orm";
import { route, json } from "@/server/context";
import { clients, payRuns, issues, messages } from "@/server/db/schema";
import { LANES } from "@/lib/engine/onboarding";
import { openCalendarRuns } from "@/server/data";

/**
 * Staff work queue: every open payroll sorted into "needs you", "waiting on client" and "on track",
 * with the reason in plain words and the next deadline. Client messages waiting for a reply count as "needs you".
 */
export const GET = route("staff", async (ctx) => {
  const db = ctx.db;
  const cls = await db.select({ id: clients.id, name: clients.name, config: clients.config }).from(clients);
  const proofIds = new Set(cls.map((c) => c.config.onboarding?.proofRunId).filter(Boolean));
  await openCalendarRuns(db, cls);
  const name = (id: string) => cls.find((x) => x.id === id)?.name ?? "";
  const runs = (await db.select().from(payRuns).orderBy(asc(payRuns.payDate))) as (typeof payRuns.$inferSelect)[];
  const allIssues = await db.select({ payRunId: issues.payRunId, version: issues.version, status: issues.status, severity: issues.severity, clearableBy: issues.clearableBy, clientAnswer: issues.clientAnswer }).from(issues);
  const msgs = await db.select().from(messages).orderBy(asc(messages.createdAt));
  const items: { bucket: "needs_you" | "waiting" | "on_track"; kind: string; clientId: string; clientName: string; runId?: string; label?: string; payDate?: string; reason: string; due?: string | null; action: string; urgent?: boolean }[] = [];
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  for (const r of runs) {
    if (proofIds.has(r.id)) continue;
    if (r.status === "completed" && r.payDate < new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10)) continue;
    const iss = allIssues.filter((i) => i.payRunId === r.id && i.version === r.version && i.severity !== "info");
    const open = iss.filter((i) => i.status === "open");
    const base = { clientId: r.clientId, clientName: name(r.clientId), runId: r.id, label: r.label, payDate: r.payDate, urgent: r.status !== "completed" && r.payDate <= soon };
    const due = (d: Date | null) => (d ? d.toISOString() : null);
    switch (r.status) {
      case "awaiting_data": items.push({ ...base, bucket: "waiting", kind: "run", reason: "Hours not sent yet", due: due(r.dataDueAt), action: "Nudge" }); break;
      case "client_fixing": {
        const clientOpen = open.filter((i) => i.clearableBy === "client").length;
        items.push({ ...base, bucket: "waiting", kind: "run", reason: clientOpen ? `Client sorting flagged items: ${iss.length - clientOpen} of ${iss.length} done` : "Client has sorted everything but not sent it yet", due: due(r.dataDueAt), action: "View" }); break;
      }
      case "bureau_review": {
        const blockers = open.length;
        items.push({ ...base, bucket: "needs_you", kind: "run", reason: blockers ? `Client sent it. ${blockers} must-fix item${blockers > 1 ? "s" : ""} for you to sign off` : "Client sent it. Nothing left to sign off: approve for Sage", action: blockers ? "Review" : "Approve" }); break;
      }
      case "approved_for_processing": items.push({ ...base, bucket: "needs_you", kind: "run", reason: "Ready to process in Sage", action: "Process now" }); break;
      case "processing": {
        const rec = r.reconciliation;
        const bad = rec ? rec.rows.filter((x) => x.statuses[0] !== "ok").length + rec.unmatchedBankPayments.length : 0;
        items.push({ ...base, bucket: "needs_you", kind: "run", reason: !rec ? "In Sage: drop in Sage's reports when done" : bad ? `Sage doesn't match what the client approved: ${bad} difference${bad > 1 ? "s" : ""}` : "Sage matches. Send to the client for approval", action: bad ? "See the differences" : "Continue", urgent: base.urgent || bad > 0 }); break;
      }
      case "awaiting_client_approval":
        if (r.clientApprovedAt) items.push({ ...base, bucket: "needs_you", kind: "run", reason: "Client approved. Pay, file and close", action: "Close" });
        else items.push({ ...base, bucket: "waiting", kind: "run", reason: "Waiting for the client to approve", due: due(r.approveBy), action: "View" });
        break;
      case "completed": items.push({ ...base, bucket: "on_track", kind: "run", reason: `Paid ${r.payDate}`, action: "View", urgent: false }); break;
    }
  }
  // Client messages with no staff reply after them.
  for (const cl of cls) {
    const thread = msgs.filter((m) => m.clientId === cl.id);
    const last = thread[thread.length - 1];
    if (last && last.authorRole === "client") items.push({ bucket: "needs_you", kind: "message", clientId: cl.id, clientName: cl.name, runId: last.payRunId ?? undefined, reason: `Client asked: "${last.body.slice(0, 120)}"`, action: "Reply", due: null });
  }
  // Clients still being set up: one item each, until they go live.
  for (const cl of cls) {
    const ob = cl.config.onboarding;
    if (ob && !ob.liveAt) items.push({ bucket: "needs_you", kind: "setup", clientId: cl.id, clientName: cl.name, reason: `Setting up (${LANES.find((l) => l.key === ob.lane)?.name.toLowerCase()}). Not live yet.`, action: "Continue setup", due: null });
  }
  const order = (i: (typeof items)[number]) => `${i.urgent ? 0 : 1}${i.payDate ?? "9999"}`;
  items.sort((a, b) => order(a).localeCompare(order(b)));
  return json({ today, items });
});
