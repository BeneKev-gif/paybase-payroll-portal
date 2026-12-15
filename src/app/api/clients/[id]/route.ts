import { route, json } from "@/server/context";
import { loadClient } from "@/server/data";

export const GET = route<{ id: string }>("signed-in", async (ctx) => {
  const cl = await loadClient(ctx, ctx.params.id);
  if (!cl) return json({ error: "Not found" }, 404);
  return json(cl);
});
