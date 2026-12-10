/**
 * Seeds a local or staging database with demo users and a synthetic client.
 * Usage: DATABASE_URL=postgres://... STAFF_PASSWORD=... CLIENT_PASSWORD=... npm run seed
 * Never seeds real client data.
 */
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { webcrypto } from "node:crypto";
import * as schema from "../worker/db/schema";
import { clients, users, employees, payRuns } from "../worker/db/schema";
import { hashPassword } from "../worker/auth";
import { BEAST_PRESET } from "../src/engine";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

const url = process.env.DATABASE_URL ?? "postgres://paybase:paybase@localhost:5432/paybase";
const staffPw = process.env.STAFF_PASSWORD ?? "demo-staff-password";
const clientPw = process.env.CLIENT_PASSWORD ?? "demo-client-password";

const pg = new Client({ connectionString: url });
await pg.connect();
const db = drizzle(pg, { schema });

const [existing] = await db.select().from(clients).where(eq(clients.name, "Demo Bistro"));
const client = existing ?? (await db.insert(clients).values({ name: "Demo Bistro", config: { ...BEAST_PRESET, clientName: "Demo Bistro" } }).returning())[0];

for (const u of [
  { email: "staff@example.com", name: "Jordan (Ark Benefits demo)", role: "staff" as const, clientId: null, pw: staffPw },
  { email: "client@example.com", name: "Sam (Demo Bistro)", role: "client" as const, clientId: client.id, pw: clientPw },
]) {
  const [found] = await db.select().from(users).where(eq(users.email, u.email));
  if (found) await db.update(users).set({ name: u.name }).where(eq(users.id, found.id));
  else await db.insert(users).values({ email: u.email, name: u.name, role: u.role, clientId: u.clientId, passwordHash: await hashPassword(u.pw) });
}

const names = [["Alex", "Morgan"], ["Sam", "Taylor"], ["Jo", "Patel"], ["Chris", "Evans"], ["Priya", "Shah"], ["Tom", "Hughes"]];
for (const [i, [f, s]] of names.entries()) {
  const ref = String(101 + i);
  const [e] = await db.select().from(employees).where(eq(employees.employeeRef, ref));
  if (!e) await db.insert(employees).values({ clientId: client.id, employeeRef: ref, forename: f, surname: s, dateOfBirth: i === 4 ? null : `199${i}-0${i + 1}-15`,
    niNumber: i === 2 ? null : `AB12345${i}C`, sortCode: "200000", accountNumber: `5555000${i}`, holidayBalanceHours: 20 });
}
const runs = await db.select().from(payRuns).where(eq(payRuns.clientId, client.id));
if (!runs.length) await db.insert(payRuns).values({ clientId: client.id, label: "Week 1 demo", periodStart: "2027-01-04", periodEnd: "2027-01-17", payDate: "2027-01-22" });

console.log("Seeded. Staff: staff@example.com, client: client@example.com");
await pg.end();
