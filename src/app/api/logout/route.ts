import { route, json } from "@/server/context";
import { endSession } from "@/server/auth";

export const POST = route("public", async () => {
  await endSession();
  return json({ ok: true });
});
