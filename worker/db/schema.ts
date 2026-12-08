import { boolean, date, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { ClientConfig, PayLine, PaymentSummaryRow, Reconciliation, RunTotals } from "../../src/engine";

export const clients = pgTable("clients", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  config: jsonb("config").$type<ClientConfig>().notNull(),
  contactEmail: text("contact_email"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  role: text("role", { enum: ["staff", "client"] }).notNull(),
  clientId: uuid("client_id").references(() => clients.id),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("users_email").on(t.email)]);

export const employees = pgTable("employees", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: uuid("client_id").references(() => clients.id).notNull(),
  employeeRef: text("employee_ref").notNull(),
  forename: text("forename").notNull(),
  surname: text("surname").notNull(),
  dateOfBirth: date("date_of_birth"),
  niNumber: text("ni_number"),
  sortCode: text("sort_code"),
  accountNumber: text("account_number"),
  bankVerifiedBy: text("bank_verified_by"),
  isApprentice: boolean("is_apprentice").default(false).notNull(),
  apprenticeStartDate: date("apprentice_start_date"),
  startDate: date("start_date"),
  leaveDate: date("leave_date"),
  holidayBalanceHours: numeric("holiday_balance_hours", { precision: 8, scale: 2, mode: "number" }),
  details: jsonb("details").$type<Record<string, string>>(), // remaining onboarding-template fields
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [uniqueIndex("employees_client_ref").on(t.clientId, t.employeeRef)]);

export const RUN_STATUSES = ["awaiting_data", "client_fixing", "bureau_review", "approved_for_processing", "processing", "awaiting_client_approval", "completed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const payRuns = pgTable("pay_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: uuid("client_id").references(() => clients.id).notNull(),
  label: text("label").notNull(),
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  payDate: date("pay_date").notNull(),
  /** Deadlines shown to the client and used to sort the staff work queue. */
  dataDueAt: timestamp("data_due_at", { withTimezone: true }),
  approveBy: timestamp("approve_by", { withTimezone: true }),
  status: text("status", { enum: RUN_STATUSES }).default("awaiting_data").notNull(),
  sourceFileName: text("source_file_name"),
  sourceFileKey: text("source_file_key"),
  version: integer("version").default(0).notNull(),
  lines: jsonb("lines").$type<PayLine[]>(),
  totals: jsonb("totals").$type<RunTotals>(),
  clientStatedGross: numeric("client_stated_gross", { precision: 12, scale: 2 }),
  netPay: numeric("net_pay", { precision: 12, scale: 2 }),
  pensionTotal: numeric("pension_total", { precision: 12, scale: 2 }),
  bankCheck: jsonb("bank_check").$type<{ level: string; message: string }[]>(),
  bankFileMatchesNet: boolean("bank_file_matches_net").default(false).notNull(),
  /** Sage Payment Summary (Part 1 + 2) for this run, per employee. */
  sageSummary: jsonb("sage_summary").$type<PaymentSummaryRow[]>(),
  /** Employee-by-employee tie-out: approved data -> Sage -> bank file. Bank names/amounts only, no account numbers. */
  reconciliation: jsonb("reconciliation").$type<Reconciliation>(),
  checklistManual: jsonb("checklist_manual").$type<Record<string, { by: string; at: string; note?: string }>>().default({}).notNull(),
  clientApprovedBy: text("client_approved_by"),
  clientApprovedAt: timestamp("client_approved_at", { withTimezone: true }),
  sageFileAt: timestamp("sage_file_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("pay_runs_client").on(t.clientId)]);

export const issues = pgTable("issues", {
  id: uuid("id").primaryKey().defaultRandom(),
  payRunId: uuid("pay_run_id").references(() => payRuns.id, { onDelete: "cascade" }).notNull(),
  version: integer("version").notNull(),
  code: text("code").notNull(),
  severity: text("severity", { enum: ["blocker", "warning", "info"] }).notNull(),
  clearableBy: text("clearable_by", { enum: ["bureau", "client"] }).notNull(),
  employeeRef: text("employee_ref"),
  rowNumbers: jsonb("row_numbers").$type<number[]>(),
  title: text("title").notNull(),
  detail: text("detail").notNull(),
  status: text("status", { enum: ["open", "accepted", "signed_off"] }).default("open").notNull(),
  resolution: text("resolution"),
  resolvedBy: text("resolved_by"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  /** The client's set answer ("Has left", "Details supplied"…). On bureau items it informs sign-off but does not close the item. */
  clientAnswer: text("client_answer"),
  clientAnswerBy: text("client_answer_by"),
  clientAnswerAt: timestamp("client_answer_at", { withTimezone: true }),
}, (t) => [index("issues_run").on(t.payRunId)]);

export const messages = pgTable("messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: uuid("client_id").references(() => clients.id).notNull(),
  payRunId: uuid("pay_run_id").references(() => payRuns.id, { onDelete: "cascade" }),
  authorName: text("author_name").notNull(),
  authorRole: text("author_role", { enum: ["staff", "client"] }).notNull(),
  kind: text("kind", { enum: ["message", "request"] }).default("message").notNull(),
  body: text("body").notNull(),
  requestDone: boolean("request_done").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const documents = pgTable("documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: uuid("client_id").references(() => clients.id).notNull(),
  payRunId: uuid("pay_run_id").references(() => payRuns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind").notNull(), // source, sage_import, checklist, bank_file, report, payslips
  storageKey: text("storage_key").notNull(),
  visibleToClient: boolean("visible_to_client").default(false).notNull(),
  uploadedBy: text("uploaded_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const invoices = pgTable("invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: uuid("client_id").references(() => clients.id).notNull(),
  payRunId: uuid("pay_run_id").references(() => payRuns.id),
  reference: text("reference").notNull(),
  description: text("description").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  dueDate: date("due_date").notNull(),
  status: text("status", { enum: ["unpaid", "paid", "void"] }).default("unpaid").notNull(),
  paymentUrl: text("payment_url"), // link from Xero/QuickBooks; the portal does not take payments itself
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  clientId: uuid("client_id"),
  payRunId: uuid("pay_run_id"),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  detail: jsonb("detail"),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("audit_run").on(t.payRunId)]);
