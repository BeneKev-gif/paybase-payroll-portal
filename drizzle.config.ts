import { defineConfig } from "drizzle-kit";
export default defineConfig({
  schema: "./worker/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://paybase:paybase@localhost:5432/paybase" },
});
