# Paybase payroll portal

A client portal and bureau workspace that sits in front of Sage 50 Payroll. One system, two views:

- **Clients** upload their payroll report as it comes out of their own system, see a test run, fix or confirm each item, click **Run final payroll**, follow every step, message the bureau, answer requests, approve reports and see invoices.
- **Bureau staff** map each client's report once, sign off blockers, download the Sage payment import, reconcile Sage's outputs (net pay, bank file) and work through the processing checklist.

Sage stays the calculation and HMRC submission engine. This portal does not calculate tax or NI and does not submit to HMRC.

## How it works

A Next.js (App Router) app, built for Cloudflare Workers with [OpenNext](https://opennext.js.org/cloudflare) (`@opennextjs/cloudflare`), which runs the standard `next build`.

| Piece | Where |
|---|---|
| Pages | `src/app` — `login/`, and `(portal)/` for everything behind sign-in (its `layout.tsx` checks the session and draws the staff or client header) |
| Screens and components | `src/screens` (one per page, client components), `src/components` (shared UI) |
| API | `src/app/api/**/route.ts` — one route handler per endpoint, each wrapped in `route("public" \| "signed-in" \| "staff", …)` from `src/server/context.ts` (database, session check, error handling) |
| Server helpers | `src/server` — `auth.ts` (session cookie), `password.ts`, `data.ts` (shared queries and checks), `db/schema.ts` (Drizzle) |
| Hosting layer | `src/server/platform.ts` — the only file that touches Cloudflare (D1 database, R2 files, session secret). Handlers get `ctx.db` and `ctx.files` |
| Payroll engine (mapping, checks, Sage import, bank file, checklist) | `src/lib/engine` — pure TypeScript, runs in the browser and on the server, covered by `tests/` |
| Browser helpers | `src/lib` — `api.ts` (fetch wrapper), `session.tsx`, `brand.ts`, `status.ts` |
| Database | Cloudflare D1 (SQLite), EU jurisdiction, migrations in `migrations/`. Bindings are read with `getCloudflareContext()`; types in `src/env.d.ts` |
| Files (uploads, bank files, reports) | Cloudflare R2, EU jurisdiction |

Screens fetch from `/api` in the browser (client components), as the earlier single-page app did, so behaviour is unchanged.
Moving data loading into server components is possible page by page later.

### Moving to AWS later
The plan is to move to AWS eventually. What changes:
- `src/server/platform.ts`: S3 instead of R2 (two methods), another Drizzle driver instead of D1.
- `src/server/db/schema.ts` and `migrations/`: SQLite today. For Postgres (RDS/Aurora) the schema is rewritten with `drizzle-orm/pg-core` and the data copied across.
- Build and deploy: `@opennextjs/aws` (or Amplify Hosting) instead of `@opennextjs/cloudflare`, and a new deploy workflow. `wrangler.jsonc` and `open-next.config.ts` go.
Route handlers, screens and the payroll engine do not change.

### Checks in the test run
Missing employee, missing NI / date of birth / bank details, bank details of the wrong length, names that differ between rows or from the payroll record, leavers being paid, hours or rates missing, unusually high hours, row totals that do not add up, totals that differ from the client's figure, employees missing from the file, **National Minimum Wage** (whole pay period, all sites combined, tronc and tips excluded, age band from date of birth at period start, apprentice rate), **holiday pay** (per client rule, including 12.07% accrual with balances rolled forward on completion).

Severity: **Must fix** (blocker, only the bureau can sign off), **Check** (client can confirm with a written reason), **For info**. Every decision is recorded with name, time and reason.

### Checklist
`src/lib/engine/checklist.ts` holds the V6 checklist. Steps the portal does or verifies itself are ticked automatically with evidence. Steps that happen in Sage or with HMRC are never ticked automatically: a named person ticks them.

## Run locally

```bash
npm install
npm run db:migrate      # creates the local D1 copy under .wrangler/
npm run seed            # made-up Demo Bistro; logins staff@example.com / client@example.com
cp .dev.vars.example .dev.vars   # SESSION_SECRET for local sign-in
npm run dev             # next dev, http://localhost:3000 (local D1 and R2 through initOpenNextCloudflareForDev)
npm run preview         # build with OpenNext and run in workerd, as on Cloudflare
npm test                # engine tests
npm run typecheck
PAYBASE_SAMPLES=/path npm test   # also regression-test against real sample files kept outside the repo
```

## Deploy to Cloudflare

1. `npx wrangler d1 create paybase-db --jurisdiction eu` and put the id in `wrangler.jsonc`.
2. `npx wrangler d1 migrations apply paybase-db --remote`
3. `npx wrangler r2 bucket create paybase-files --jurisdiction eu`
4. `npx wrangler secret put SESSION_SECRET` (a long random string).
5. `npm run deploy` (OpenNext build, then deploy)
6. Put the staff side behind **Cloudflare Access** (Zero Trust) so staff sign in with your company identity.

## Must be done before real client data goes live

- [ ] Multi-factor sign-in for client users, and password reset / invite emails (currently staff create users in the database).
- [ ] Cloudflare Access in front of staff accounts.
- [ ] Data protection impact assessment, processor agreements (Cloudflare), retention and deletion rules.
- [ ] Confirm the Sage payment reference meanings for each client and that Sage accepts plain numbers in the Rate column.
- [ ] Confirm the holiday pay rate basis per client (basic rate or average pay, and whether tronc counts).
- [ ] Load opening holiday balances.
- [ ] Parallel-run two or three pay periods against the current manual process before giving clients logins.
- [ ] Review the NMW rate table every April (`src/lib/engine/nmw.ts`).

D1 limits worth knowing: 100 values per statement and 50 statements per request on the free Workers plan
(1,000 on Workers Paid). Bulk writes are batched to fit; move to Workers Paid before a client with hundreds of employees.

## Never commit client data
`.gitignore` blocks `.xlsx` and `.csv`. Sample files stay outside the repository.

## Deploying from GitHub (no command line)

`.github/workflows/deploy.yml` deploys automatically on every push to main (and on **Actions > Deploy to Cloudflare > Run workflow**). Without the secrets it skips quietly.
To try a branch without touching the test site, add it to `on.push.branches`: it deploys to a separate preview Worker (`paybase-portal-nextjs`, with its own `paybase-db-nextjs` and `paybase-files-nextjs`).
Test site: https://paybase-payroll-portal.kevin-ross-8db.workers.dev (made-up Demo Bistro data only).
It needs three repository secrets: `CLOUDFLARE_API_TOKEN` (Edit Cloudflare Workers template plus Account > D1 > Edit),
`CLOUDFLARE_ACCOUNT_ID` and `DEMO_PASSWORD`. On first run it creates the EU R2 bucket and
the EU D1 database, applies migrations, loads made-up demo data, deploys, and creates `SESSION_SECRET` once.
Until client MFA and invites exist, keep the workers.dev URL behind Cloudflare Access and use made-up data only.
