import { defineConfig } from "drizzle-kit";
// SQL migrations for Cloudflare D1. Apply with: npx wrangler d1 migrations apply paybase-db --local (or --remote)
export default defineConfig({ schema: "./src/server/db/schema.ts", out: "./migrations", dialect: "sqlite" });
