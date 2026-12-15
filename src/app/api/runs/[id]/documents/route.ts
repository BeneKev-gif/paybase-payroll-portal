import { route, json } from "@/server/context";
import { documents } from "@/server/db/schema";
import { audit, loadRun } from "@/server/data";

// ---------- Documents ----------
export const POST = route<{ id: string }>("staff", async (ctx) => {
  const run = await loadRun(ctx, ctx.params.id);
  if (!run) return json({ error: "Not found" }, 404);
  const form = await ctx.req.formData();
  const file = form.get("file") as File;
  const key = `${run.clientId}/${run.id}/doc-${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;
  await ctx.env.FILES.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
  const [doc] = await ctx.db.insert(documents).values({ clientId: run.clientId, payRunId: run.id, name: file.name, kind: String(form.get("kind") ?? "report"), storageKey: key, visibleToClient: form.get("visibleToClient") === "true", uploadedBy: ctx.user.name }).returning();
  await audit(ctx, `Document uploaded: ${file.name}`, { clientId: run.clientId, payRunId: run.id });
  return json(doc);
});
