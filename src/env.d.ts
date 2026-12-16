/** Cloudflare bindings, set in wrangler.jsonc. Read them with getCloudflareContext() from @opennextjs/cloudflare. */
interface CloudflareEnv {
  /** D1 database "paybase-db" (EU jurisdiction). */
  DB: D1Database;
  /** R2 bucket "paybase-files" (EU jurisdiction): uploads, starter checklists, Sage reports, bank files. */
  FILES: R2Bucket;
  /** Static assets served by the Worker (OpenNext). */
  ASSETS: Fetcher;
  /** Signs the session cookie. A Worker secret: npx wrangler secret put SESSION_SECRET (locally in .dev.vars). */
  SESSION_SECRET: string;
}
