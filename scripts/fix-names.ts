/**
 * Repairs names saved with the whole name in both first and last name (a bug fixed on 2026-12-10, when a payroll
 * file had one full-name column). Reads wrangler's JSON for those rows on stdin, writes UPDATE statements.
 * Usage: wrangler d1 execute ... --json --command "select id, forename from employees where forename = surname and instr(forename, ' ') > 0" | npx tsx scripts/fix-names.ts
 */
import { readFileSync } from "node:fs";
import { splitName } from "../src/engine/names";

const rows = (JSON.parse(readFileSync(0, "utf8"))[0]?.results ?? []) as { id: string; forename: string }[];
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
for (const r of rows) {
  const n = splitName(r.forename);
  if (n.forename && n.surname) console.log(`UPDATE employees SET forename = ${q(n.forename)}, surname = ${q(n.surname)} WHERE id = ${q(r.id)} AND forename = surname;`);
}
