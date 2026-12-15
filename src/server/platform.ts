/**
 * The only file that knows the portal runs on Cloudflare. Everything else uses `Platform`:
 * a Drizzle database, a file store and the session secret.
 *
 * Moving host (for example to AWS) means replacing this file: build `db` from another Drizzle driver
 * and implement `FileStore` with S3 (put = PutObject, get = GetObject). The route handlers do not change.
 * The schema (src/server/db/schema.ts) is SQLite today; Postgres would need it rewritten with drizzle-orm/pg-core.
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./db/schema";

export type Db = DrizzleD1Database<typeof schema>;

export interface StoredFile {
  body: ReadableStream;
  contentType: string | null;
  text(): Promise<string>;
}

/** Uploaded files, starter checklists, Sage reports and bank files. Private: only served through /api/documents. */
export interface FileStore {
  put(key: string, body: ArrayBuffer | string, contentType?: string): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
}

export interface Platform {
  db: Db;
  files: FileStore;
  sessionSecret: string;
}

/** Cloudflare R2 bucket (EU jurisdiction). */
function r2Store(bucket: R2Bucket): FileStore {
  return {
    async put(key, body, contentType) {
      await bucket.put(key, body, contentType ? { httpMetadata: { contentType } } : undefined);
    },
    async get(key) {
      const obj = await bucket.get(key);
      if (!obj) return null;
      return { body: obj.body, contentType: obj.httpMetadata?.contentType ?? null, text: () => obj.text() };
    },
  };
}

export async function getPlatform(): Promise<Platform> {
  const { env } = await getCloudflareContext({ async: true });
  return { db: drizzle(env.DB, { schema }), files: r2Store(env.FILES), sessionSecret: env.SESSION_SECRET };
}
