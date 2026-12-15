import { route, json } from "@/server/context";
import { loadRun, setStatus } from "@/server/data";

export const POST = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  await setStatus(ctx, run, "client_fixing");
  return json({ ok: true });
});
