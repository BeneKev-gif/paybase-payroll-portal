import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "./db/schema";
import type { SessionUser } from "./auth";

export interface Env {
  HYPERDRIVE: Hyperdrive;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  SESSION_SECRET: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { user: SessionUser; db: NodePgDatabase<typeof schema> };
};
