import { route, json } from "@/server/context";

export const GET = route("signed-in", (ctx) => json(ctx.user));
