import { route, json } from "@/server/context";
import { loadRun, currentIssues, setStatus } from "@/server/data";
import { waitingOnClient } from "@/lib/engine";

/** Client: "Run final payroll". Only when every item the client can clear is fixed or accepted. */
export const POST = route<{ id: string }>("signed-in", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  if (run.status !== "client_fixing") return json({ error: "Nothing to submit" }, 409);
  const open = (await currentIssues(ctx, run)).filter((i: any) => waitingOnClient(i));
  if (open.length) return json({ error: `${open.length} item(s) still need sorting first` }, 409);
  await setStatus(ctx, run, "bureau_review");
  return json({ ok: true });
});
