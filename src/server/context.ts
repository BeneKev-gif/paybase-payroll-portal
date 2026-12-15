/**
 * Wraps every API route handler: opens the database, checks who is signed in and what they may do,
 * and turns errors into the JSON the screens expect.
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import type { NextRequest } from "next/server";
import { z } from "zod";
import * as schema from "./db/schema";
import { readSession, type SessionUser } from "./auth";

export type Db = DrizzleD1Database<typeof schema>;

export interface Ctx<P = Record<string, string>> {
  req: NextRequest;
  params: P;
  /** Cloudflare D1 (SQLite, EU jurisdiction): no connection to open or close. */
  db: Db;
  user: SessionUser;
  env: CloudflareEnv;
}

export const json = (data: unknown, status = 200) => Response.json(data, { status });

/** "public": anyone. "signed-in": any signed-in user (clients are limited to their own data inside each handler). "staff": bureau staff only. */
export type Access = "public" | "signed-in" | "staff";

export function route<P extends Record<string, string> = Record<string, never>>(access: Access, handler: (ctx: Ctx<P>) => Promise<Response> | Response) {
  return async (req: NextRequest, { params }: { params: Promise<P> }) => {
    try {
      const { env } = await getCloudflareContext({ async: true });
      let user = undefined as unknown as SessionUser;
      if (access !== "public") {
        const session = await readSession(env);
        if ("error" in session) return json({ error: session.error }, 401);
        user = session.user;
        if (access === "staff" && user.role !== "staff") return json({ error: "Bureau staff only" }, 403);
      }
      return await handler({ req, params: await params, db: drizzle(env.DB, { schema }), user, env });
    } catch (err) {
      console.error(err);
      if (err instanceof z.ZodError) return json({ error: "Some details are missing or invalid", fields: err.issues }, 400);
      return json({ error: "Something went wrong. The bureau has been notified." }, 500);
    }
  };
}
