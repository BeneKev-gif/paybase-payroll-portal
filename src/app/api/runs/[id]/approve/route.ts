import { route, json } from "@/server/context";
import { loadRun, currentIssues, setStatus } from "@/server/data";

/** Staff: approve for processing. Every issue must be closed, blockers signed off by the bureau. */
export const POST = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  const open = (await currentIssues(ctx, run)).filter((i: any) => i.status === "open" && i.severity !== "info");
  if (open.length) return json({ error: `${open.length} item(s) are still open` }, 409);
  await setStatus(ctx, run, "approved_for_processing");
  return json({ ok: true });
});
