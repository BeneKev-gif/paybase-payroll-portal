import { and, desc, eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { clients, employees, payRuns, issues, documents } from "@/server/db/schema";
import { audit, insertMany, loadRun, toEngineEmployee } from "@/server/data";
import { applyMapping, canonicalRef, runChecks, totals, readAdjustmentWorkbook, adjustmentActions, waitingOnClient, type Sheet } from "@/lib/engine";

/** Upload (or re-upload) payroll data: the browser sends the parsed sheet; the server maps and checks it. */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  // Staff may still re-read the client's file until the client has Sage's figures to approve.
  const staffBeforeSage = ctx.user.role === "staff" && ["approved_for_processing", "processing"].includes(run.status);
  if (!["awaiting_data", "client_fixing", "bureau_review"].includes(run.status) && !staffBeforeSage) return json({ error: "This payroll is already being processed. Message the bureau to make a change." }, 409);
  const form = await ctx.req.formData();
  const file = form.get("file") as File | null;
  const sheetText = form.get("sheet");
  const statedGross = form.get("statedGross") ? Number(form.get("statedGross")) : null;
  const db = ctx.db;
  const [cl] = await db.select().from(clients).where(eq(clients.id, run.clientId));
  const emps = (await db.select().from(employees).where(eq(employees.clientId, run.clientId))).map(toEngineEmployee);
  const version = run.version + 1;

  // Hours: the new file, or (when only the adjustment sheet is re-sent) the hours already read.
  const mapped = sheetText ? applyMapping(JSON.parse(String(sheetText)) as Sheet, cl.config.mapping) : { lines: (run.lines ?? []).filter((l) => !l.extra), issues: [] };
  // A file nothing can be read from would only reach staff as a payroll of £0: ask for the columns to be matched instead.
  if (!mapped.lines.length) return json({ error: "We couldn't read any pay lines from this file. Match its columns (which column is the employee number, hours and so on) and try again." }, 400);

  // Adjustment sheet (salaries, additions, deductions, leavers, changes): the new one, or the last one sent for this payroll.
  const adjText = form.get("adjustments");
  const adjFile = form.get("adjustmentsFile") as File | null;
  let adjSheets: { name: string; data: Sheet }[] | null = adjText ? JSON.parse(String(adjText)) : null;
  if (adjSheets) {
    const key = `${run.clientId}/${run.id}/adjustments-v${version}.json`;
    await ctx.env.FILES.put(key, JSON.stringify(adjSheets));
    if (adjFile) {
      const fileKey = `${run.clientId}/${run.id}/adjustments-v${version}-${adjFile.name.replace(/[^\w.-]/g, "_")}`;
      await ctx.env.FILES.put(fileKey, await adjFile.arrayBuffer());
      await db.insert(documents).values({ clientId: run.clientId, payRunId: run.id, name: `${adjFile.name} (version ${version})`, kind: "source", storageKey: fileKey, visibleToClient: true, uploadedBy: ctx.user.name });
    }
    await db.insert(documents).values({ clientId: run.clientId, payRunId: run.id, name: `Adjustment sheet as read (version ${version})`, kind: "adjustments", storageKey: key, visibleToClient: false, uploadedBy: ctx.user.name });
  } else {
    const [last] = await db.select().from(documents).where(and(eq(documents.payRunId, run.id), eq(documents.kind, "adjustments"))).orderBy(desc(documents.createdAt)).limit(1);
    const obj = last ? await ctx.env.FILES.get(last.storageKey) : null;
    adjSheets = obj ? JSON.parse(await obj.text()) : null;
  }
  const adj = adjSheets ? readAdjustmentWorkbook(adjSheets) : null;
  const allLines = adj ? [...mapped.lines, ...adj.lines] : mapped.lines;
  const startDates = new Map(emps.map((e) => [canonicalRef(e.employeeRef), e.startDate ?? null]));
  const found = [...mapped.issues, ...(adj?.issues ?? []), ...runChecks(allLines, { config: cl.config, employees: emps, periodStart: run.periodStart, periodEnd: run.periodEnd, clientStatedGross: statedGross }),
    ...(adj ? adjustmentActions(adj, { periodStart: run.periodStart, periodEnd: run.periodEnd, startDates }) : [])];

  let sourceFileKey: string | null = null;
  if (file) {
    sourceFileKey = `${run.clientId}/${run.id}/source-v${version}-${file.name.replace(/[^\w.-]/g, "_")}`;
    await ctx.env.FILES.put(sourceFileKey, await file.arrayBuffer());
    await db.insert(documents).values({ clientId: run.clientId, payRunId: run.id, name: `${file.name} (version ${version})`, kind: "source", storageKey: sourceFileKey, visibleToClient: true, uploadedBy: ctx.user.name });
  }

  // Carry forward earlier decisions on identical issues so people do not re-confirm the same thing after a re-upload.
  const previous = await db.select().from(issues).where(and(eq(issues.payRunId, run.id), eq(issues.version, run.version)));
  const key = (i: { code: string; employeeRef?: string | null; title: string }) => `${i.code}|${i.employeeRef ?? ""}|${i.title}`;
  const decided = new Map(previous.filter((p) => p.status !== "open" || p.clientAnswer).map((p) => [key(p), p]));
  // Staff re-reading a file the client already sent keeps it with staff, unless the new read needs the client.
  const nextStatus = ctx.user.role === "staff" && ["bureau_review", "approved_for_processing", "processing"].includes(run.status)
    && !found.some((i) => { const p = decided.get(key(i)); return waitingOnClient({ ...i, status: p?.status ?? "open", clientAnswer: p?.clientAnswer ?? null }); }) ? "bureau_review" : "client_fixing";
  if (found.length) await insertMany(db, issues, found.map((i) => {
    const prev = decided.get(key(i));
    return { payRunId: run.id, version, code: i.code, severity: i.severity, clearableBy: i.clearableBy, employeeRef: i.employeeRef ?? null, rowNumbers: i.rowNumbers ?? null, title: i.title, detail: i.detail,
      status: prev?.status ?? "open", resolution: prev?.resolution ?? null, resolvedBy: prev?.resolvedBy ?? null, resolvedAt: prev?.resolvedAt ?? null,
      clientAnswer: prev?.clientAnswer ?? null, clientAnswerBy: prev?.clientAnswerBy ?? null, clientAnswerAt: prev?.clientAnswerAt ?? null };
  }));

  await db.update(payRuns).set({ version, lines: allLines, totals: totals(allLines, statedGross), clientStatedGross: statedGross?.toFixed(2) ?? null,
    sourceFileName: file?.name ?? run.sourceFileName, sourceFileKey: sourceFileKey ?? run.sourceFileKey, status: nextStatus, sageFileAt: null, updatedAt: new Date() }).where(eq(payRuns.id, run.id));
  await audit(ctx, `Test run on uploaded data (version ${version})`, { clientId: run.clientId, payRunId: run.id }, { lines: allLines.length, adjustments: adj?.lines.length ?? 0, blockers: found.filter((i) => i.severity === "blocker").length, warnings: found.filter((i) => i.severity === "warning").length });
  return json({ version, lines: allLines.length, issues: found.length });
});
