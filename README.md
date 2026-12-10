# Paybase payroll portal

A client portal and bureau workspace that sits in front of Sage 50 Payroll. One system, two views:

- **Clients** upload their payroll report as it comes out of their own system, see a test run, fix or confirm each item, click **Run final payroll**, follow every step, message the bureau, answer requests, approve reports and see invoices.
- **Bureau staff** map each client's report once, sign off blockers, download the Sage payment import, reconcile Sage's outputs (net pay, bank file) and work through the processing checklist.

Sage stays the calculation and HMRC submission engine. This portal does not calculate tax or NI and does not submit to HMRC.

## How it works

| Piece | Where |
|---|---|
| Payroll engine (mapping, checks, Sage import, bank file, checklist) | `src/engine` — pure TypeScript, runs in the browser and on the server |
| API | `worker/index.ts` — Hono on Cloudflare Workers |
| Database | Cloudflare D1 (SQLite), EU jurisdiction, schema in `worker/db/schema.ts`, migrations in `migrations/` |
| Files (uploads, bank files, reports) | Cloudflare R2, EU jurisdiction |
| Front end | React SPA in `src/client`, served as Workers static assets |

### Checks in the test run
Missing employee, missing NI / date of birth / bank details, bank details of the wrong length, names that differ between rows or from the payroll record, leavers being paid, hours or rates missing, unusually high hours, row totals that do not add up, totals that differ from the client's figure, employees missing from the file, **National Minimum Wage** (whole pay period, all sites combined, tronc and tips excluded, age band from date of birth at period start, apprentice rate), **holiday pay** (per client rule, including 12.07% accrual with balances rolled forward on completion).

Severity: **Must fix** (blocker, only the bureau can sign off), **Check** (client can confirm with a written reason), **For info**. Every decision is recorded with name, time and reason.

### Checklist
`src/engine/checklist.ts` holds the V6 checklist. Steps the portal does or verifies itself are ticked automatically with evidence. Steps that happen in Sage or with HMRC are never ticked automatically: a named person ticks them.

## Run locally

```bash
npm install
npm run db:migrate      # creates the local D1 copy under .wrangler/
npm run seed            # made-up Demo Bistro; logins staff@example.com / client@example.com
npm run dev             # http://localhost:5173
npm test                # engine tests
PAYBASE_SAMPLES=/path npm test   # also regression-test against real sample files kept outside the repo
```

## Deploy to Cloudflare

1. `npx wrangler d1 create paybase-db --jurisdiction eu` and put the id in `wrangler.jsonc`.
2. `npx wrangler d1 migrations apply paybase-db --remote`
3. `npx wrangler r2 bucket create paybase-files --jurisdiction eu`
4. `npx wrangler secret put SESSION_SECRET` (a long random string).
5. `npm run deploy`
6. Put the staff side behind **Cloudflare Access** (Zero Trust) so staff sign in with your company identity.

## Must be done before real client data goes live

- [ ] Multi-factor sign-in for client users, and password reset / invite emails (currently staff create users in the database).
- [ ] Cloudflare Access in front of staff accounts.
- [ ] Data protection impact assessment, processor agreements (Cloudflare), retention and deletion rules.
- [ ] Confirm the Sage payment reference meanings for each client and that Sage accepts plain numbers in the Rate column.
- [ ] Confirm the holiday pay rate basis per client (basic rate or average pay, and whether tronc counts).
- [ ] Load opening holiday balances.
- [ ] Parallel-run two or three pay periods against the current manual process before giving clients logins.
- [ ] Review the NMW rate table every April (`src/engine/nmw.ts`).

D1 limits worth knowing: 100 values per statement and 50 statements per request on the free Workers plan
(1,000 on Workers Paid). Bulk writes are batched to fit; move to Workers Paid before a client with hundreds of employees.

## Never commit client data
`.gitignore` blocks `.xlsx` and `.csv`. Sample files stay outside the repository.

## Deploying from GitHub (no command line)

`.github/workflows/deploy.yml` deploys automatically on every push to main (and on **Actions > Deploy to Cloudflare > Run workflow**). Without the secrets it skips quietly.
Test site: https://paybase-payroll-portal.kevin-ross-8db.workers.dev (made-up Demo Bistro data only).
It needs three repository secrets: `CLOUDFLARE_API_TOKEN` (Edit Cloudflare Workers template plus Account > D1 > Edit),
`CLOUDFLARE_ACCOUNT_ID` and `DEMO_PASSWORD`. On first run it creates the EU R2 bucket and
the EU D1 database, applies migrations, loads made-up demo data, deploys, and creates `SESSION_SECRET` once.
Until client MFA and invites exist, keep the workers.dev URL behind Cloudflare Access and use made-up data only.
