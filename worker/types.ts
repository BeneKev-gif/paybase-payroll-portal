import type { DrizzleD1Database } from "drizzle-orm/d1";
import type * as schema from "./db/schema";
import type { SessionUser } from "./auth";

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  SESSION_SECRET: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { user: SessionUser; db: DrizzleD1Database<typeof schema> };
};
