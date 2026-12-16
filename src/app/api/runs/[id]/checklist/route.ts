import { route, json } from "@/server/context";
import { loadRun, checklistFor } from "@/server/data";

export const GET = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  return json(await checklistFor(ctx, run));
});
