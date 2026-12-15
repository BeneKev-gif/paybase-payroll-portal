import { eq } from "drizzle-orm";
import { route, json } from "@/server/context";
import { canAccessClient } from "@/server/auth";
import { documents } from "@/server/db/schema";
import { audit } from "@/server/data";

export const GET = route<{ id: string }>("signed-in", async (ctx) => {
  const [doc] = await ctx.db.select().from(documents).where(eq(documents.id, ctx.params.id));
  const u = ctx.user;
  if (!doc || !canAccessClient(u, doc.clientId) || (u.role === "client" && !doc.visibleToClient)) return json({ error: "Not found" }, 404);
  const obj = await ctx.env.FILES.get(doc.storageKey);
  if (!obj) return json({ error: "File missing" }, 404);
  await audit(ctx, `Document downloaded: ${doc.name}`, { clientId: doc.clientId, payRunId: doc.payRunId });
  return new Response(obj.body, { headers: { "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream", "Content-Disposition": `${ctx.req.nextUrl.searchParams.get("inline") ? "inline" : "attachment"}; filename="${doc.name.replace(/"/g, "")}"` } });
});
