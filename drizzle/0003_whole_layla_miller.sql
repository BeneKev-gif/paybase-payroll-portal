ALTER TABLE "issues" ADD COLUMN "client_answer" text;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "client_answer_by" text;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "client_answer_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pay_runs" ADD COLUMN "data_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pay_runs" ADD COLUMN "approve_by" timestamp with time zone;