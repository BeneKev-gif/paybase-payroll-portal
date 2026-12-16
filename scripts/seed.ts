/**
 * Writes SQL that seeds the made-up "Demo Bistro" client and two demo logins. Never real client data.
 * Usage: STAFF_PASSWORD=... CLIENT_PASSWORD=... npx tsx scripts/seed.ts > seed.sql
 *        npx wrangler d1 execute paybase-db --remote --file seed.sql   (or --local for the dev database)
 * Safe to run again: existing rows are kept, demo login names and passwords are refreshed.
 *
 * CLEAR_ALL=1 first empties the test site: every employee, payroll, flagged item, message, invoice, document record
 * and audit entry, and the client's saved column layouts. The two logins and the Demo Bistro client stay, with one
 * new empty payroll. The made-up demo people are then not put back on later deploys (so people can be added from
 * scratch) until RESTORE_DEMO_PEOPLE=1. Files in storage are deleted by the workflow before this runs.
 */
import { webcrypto } from "node:crypto";
import { hashPassword } from "@/server/password";
import { BEAST_PRESET } from "@/lib/engine";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

// Trimmed: a space or line break pasted into the GitHub secret by accident would otherwise become part of the password.
const staffPw = (process.env.STAFF_PASSWORD ?? "demo-staff-password").trim();
const clientPw = (process.env.CLIENT_PASSWORD ?? "demo-client-password").trim();
const q = (v: unknown) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const now = Date.now();
const out: string[] = [];

const CLIENT_ID = "00000000-0000-4000-8000-00000000d3b0";
const NO_DEMO_PEOPLE = "Test data cleared: demo people not loaded";
if (process.env.CLEAR_ALL === "1") {
  for (const t of ["issues", "messages", "invoices", "documents", "pay_runs", "employees", "audit_log"]) out.push(`DELETE FROM ${t};`);
  out.push(`UPDATE clients SET config = ${q(JSON.stringify({ ...BEAST_PRESET, clientName: "Demo Bistro" }))} WHERE id = ${q(CLIENT_ID)};`);
  out.push(`INSERT INTO audit_log (id, client_id, pay_run_id, actor, action, detail, at) VALUES (${q(crypto.randomUUID())}, NULL, NULL, 'System', ${q(NO_DEMO_PEOPLE)}, NULL, ${now});`);
}
if (process.env.RESTORE_DEMO_PEOPLE === "1") out.push(`DELETE FROM audit_log WHERE action = ${q(NO_DEMO_PEOPLE)};`);
out.push(`INSERT INTO clients (id, name, config, created_at) VALUES (${q(CLIENT_ID)}, 'Demo Bistro', ${q(JSON.stringify({ ...BEAST_PRESET, clientName: "Demo Bistro" }))}, ${now}) ON CONFLICT(id) DO NOTHING;`);

for (const u of [
  { id: "00000000-0000-4000-8000-0000000057a1", email: "staff@example.com", name: "Jordan (payroll team demo)", role: "staff", clientId: null, pw: staffPw },
  { id: "00000000-0000-4000-8000-00000000c11e", email: "client@example.com", name: "Sam (Demo Bistro)", role: "client", clientId: CLIENT_ID, pw: clientPw },
]) {
  const hash = await hashPassword(u.pw);
  out.push(`INSERT INTO users (id, email, name, role, client_id, password_hash, created_at) VALUES (${q(u.id)}, ${q(u.email)}, ${q(u.name)}, ${q(u.role)}, ${q(u.clientId)}, ${q(hash)}, ${now})
  ON CONFLICT(email) DO UPDATE SET name = excluded.name, password_hash = excluded.password_hash;`);
}

const names = [["Alex", "Morgan"], ["Sam", "Taylor"], ["Jo", "Patel"], ["Chris", "Evans"], ["Priya", "Shah"], ["Tom", "Hughes"]];
for (const [i, [f, s]] of names.entries()) {
  // Made-up people. Priya (105) is left without date of birth, gender or address, to show the "missing details" list.
  const details = i === 4 ? {} : { gender: i % 2 ? "Female" : "Male", address: `${10 + i} Demo Street, Testford`, postcode: `ZZ${i + 1} 1ZZ` };
  out.push(`INSERT INTO employees (id, client_id, employee_ref, forename, surname, date_of_birth, ni_number, sort_code, account_number, bank_verified_by, is_apprentice, start_date, holiday_balance_hours, details, updated_at)
  SELECT ${q(`00000000-0000-4000-8000-0000000e0${101 + i}`)}, ${q(CLIENT_ID)}, ${q(String(101 + i))}, ${q(f)}, ${q(s)}, ${q(i === 4 ? null : `199${i}-0${i + 1}-15`)}, ${q(i === 2 ? null : `AB12345${i}C`)}, '200000', ${q(`5555000${i}`)}, 'Demo data', 0, ${q(`202${i % 4}-0${i + 1}-01`)}, 20, ${q(JSON.stringify(details))}, ${now}
  WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = ${q(NO_DEMO_PEOPLE)})
  ON CONFLICT(client_id, employee_ref) DO UPDATE SET start_date = COALESCE(employees.start_date, excluded.start_date), details = COALESCE(employees.details, excluded.details);`);
}

// One open fortnightly payroll, paid on the second Friday from today.
const pay = new Date(); pay.setUTCHours(0, 0, 0, 0);
pay.setUTCDate(pay.getUTCDate() + ((5 - pay.getUTCDay() + 7) % 7) + 7);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const minus = (days: number, hh = 0) => { const d = new Date(pay); d.setUTCDate(d.getUTCDate() - days); d.setUTCHours(hh); return d; };
const label = `Fortnight ${minus(18).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} to ${minus(5).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
out.push(`INSERT INTO pay_runs (id, client_id, label, period_start, period_end, pay_date, data_due_at, approve_by, status, version, bank_file_matches_net, checklist_manual, created_at, updated_at)
  SELECT '00000000-0000-4000-8000-0000000a0001', ${q(CLIENT_ID)}, ${q(label)}, ${q(iso(minus(18)))}, ${q(iso(minus(5)))}, ${q(iso(pay))}, ${minus(4, 12).getTime()}, ${minus(1, 15).getTime()}, 'awaiting_data', 0, 0, '{}', ${now}, ${now}
  WHERE NOT EXISTS (SELECT 1 FROM pay_runs WHERE client_id = ${q(CLIENT_ID)});`);

console.log(out.join("\n"));
