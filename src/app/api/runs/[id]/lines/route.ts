import { route, json } from "@/server/context";
import { loadRun } from "@/server/data";

export const GET = route<{ id: string }>("signed-in", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  return json(run.lines ?? []);
});
