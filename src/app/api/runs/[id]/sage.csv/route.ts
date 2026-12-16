import { eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { clients, employees, payRuns } from "@/server/db/schema";
import { audit, loadRun, setStatus, toEngineEmployee } from "@/server/data";
import { buildSageLines, missingSageRefs, round2, sageCsv, sageTotal, totals } from "@/lib/engine";

/** Staff: the Sage 50 payment import for an approved payroll. Downloading it moves the payroll to "processing". */
export const GET = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run || !run.lines) return json({ error: "Not found" }, 404);
  if (!["approved_for_processing", "processing", "awaiting_client_approval", "completed"].includes(run.status)) return json({ error: "Approve the payroll before producing the Sage file" }, 409);
  const [cl] = await ctx.db.select().from(clients).where(eq(clients.id, run.clientId));
  const emps = (await ctx.db.select().from(employees).where(eq(employees.clientId, run.clientId))).map(toEngineEmployee);
  const all = buildSageLines(run.lines, cl.config, emps);
  const noRef = missingSageRefs(all);
  if (noRef.length) return json({ error: `${noRef.length} ${noRef.length === 1 ? "person has" : "people have"} no Sage employee reference (${noRef.slice(0, 8).join(", ")}${noRef.length > 8 ? "…" : ""}). Load the Sage employee report on People, then try again.` }, 409);
  const sage = all.filter((l) => !l.deduction);
  const check = sageTotal(sage), expected = totals(run.lines).gross;
  // Pennies of rounding (at most 1p per line in the file) go through with a note; more than that is a real gap.
  const diff = round2(check - expected);
  const tooBig = Math.abs(diff) > Math.max(0.01, sage.length * 0.01);
  const note = diff === 0 ? "" : `The Sage file comes to £${check.toFixed(2)}, ${Math.abs(diff * 100).toFixed(0)}p ${diff > 0 ? "more" : "less"} than the approved gross of £${expected.toFixed(2)}. ${tooBig ? " Downloaded anyway with a recorded reason." : " That's rounding: Sage works out each payment line to the penny. Sage's own reports are what the client signs off."}`;
  const reason = (ctx.req.nextUrl.searchParams.get("reason") ?? "").trim();
  if (tooBig && reason.length < 5) return json({ needsReason: true, error: `The Sage file comes to ${check.toFixed(2)} but the approved gross is ${expected.toFixed(2)}, usually because some pay has no Sage payment code for its site. Check the payment codes in this client's settings.` }, 409);
  if (run.status === "approved_for_processing") await setStatus(ctx, run, "processing");
  await ctx.db.update(payRuns).set({ sageFileAt: new Date() }).where(eq(payRuns.id, run.id));
  await audit(ctx, note ? `Sage import file downloaded (difference ${diff.toFixed(2)}${reason ? `, reason: ${reason}` : ""})` : "Sage import file downloaded", { clientId: run.clientId, payRunId: run.id }, { lines: sage.length, total: check, approvedGross: expected, ...(note ? { note } : {}) });
  const name = `${cl.name}_${run.label}_SAGE_IMPORT.csv`.toUpperCase().replace(/[^A-Z0-9._-]+/g, "_");
  return new Response(sageCsv(sage, { poundSign: cl.config.sageRateWithPoundSign }), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, ...(note ? { "X-Sage-Note": encodeURIComponent(note) } : {}) } });
});
