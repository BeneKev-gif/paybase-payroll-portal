/**
 * Wraps every API route handler: opens the database, checks who is signed in and what they may do,
 * and turns errors into the JSON the screens expect.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";
import { readSession, type SessionUser } from "./auth";
import { getPlatform, type Db, type FileStore } from "./platform";

export type { Db, FileStore };

export interface Ctx<P = Record<string, string>> {
  req: NextRequest;
  params: P;
  /** Drizzle database (Cloudflare D1, SQLite, EU jurisdiction today: see platform.ts). */
  db: Db;
  /** Stored files (Cloudflare R2, EU jurisdiction today). */
  files: FileStore;
  sessionSecret: string;
  user: SessionUser;
}

export const json = (data: unknown, status = 200) => Response.json(data, { status });

/** "public": anyone. "signed-in": any signed-in user (clients are limited to their own data inside each handler). "staff": bureau staff only. */
export type Access = "public" | "signed-in" | "staff";

export function route<P extends Record<string, string> = Record<string, never>>(access: Access, handler: (ctx: Ctx<P>) => Promise<Response> | Response) {
  return async (req: NextRequest, { params }: { params: Promise<P> }) => {
    try {
      const { db, files, sessionSecret } = await getPlatform();
      let user = undefined as unknown as SessionUser;
      if (access !== "public") {
        const session = await readSession(sessionSecret);
        if ("error" in session) return json({ error: session.error }, 401);
        user = session.user;
        if (access === "staff" && user.role !== "staff") return json({ error: "Bureau staff only" }, 403);
      }
      return await handler({ req, params: await params, db, files, sessionSecret, user });
    } catch (err) {
      console.error(err);
      if (err instanceof z.ZodError) return json({ error: "Some details are missing or invalid", fields: err.issues }, 400);
      return json({ error: "Something went wrong. The bureau has been notified." }, 500);
    }
  };
}
