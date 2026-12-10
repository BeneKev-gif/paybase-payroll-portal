CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text,
	`pay_run_id` text,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`detail` text,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_run` ON `audit_log` (`pay_run_id`);--> statement-breakpoint
CREATE TABLE `clients` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`config` text NOT NULL,
	`contact_email` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`pay_run_id` text,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`storage_key` text NOT NULL,
	`visible_to_client` integer DEFAULT false NOT NULL,
	`uploaded_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pay_run_id`) REFERENCES `pay_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `employees` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`employee_ref` text NOT NULL,
	`forename` text NOT NULL,
	`surname` text NOT NULL,
	`date_of_birth` text,
	`ni_number` text,
	`sort_code` text,
	`account_number` text,
	`bank_verified_by` text,
	`is_apprentice` integer DEFAULT false NOT NULL,
	`apprentice_start_date` text,
	`start_date` text,
	`leave_date` text,
	`holiday_balance_hours` real,
	`details` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `employees_client_ref` ON `employees` (`client_id`,`employee_ref`);--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`pay_run_id` text,
	`reference` text NOT NULL,
	`description` text NOT NULL,
	`amount` text NOT NULL,
	`due_date` text NOT NULL,
	`status` text DEFAULT 'unpaid' NOT NULL,
	`payment_url` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pay_run_id`) REFERENCES `pay_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `issues` (
	`id` text PRIMARY KEY NOT NULL,
	`pay_run_id` text NOT NULL,
	`version` integer NOT NULL,
	`code` text NOT NULL,
	`severity` text NOT NULL,
	`clearable_by` text NOT NULL,
	`employee_ref` text,
	`row_numbers` text,
	`title` text NOT NULL,
	`detail` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`resolution` text,
	`resolved_by` text,
	`resolved_at` integer,
	`client_answer` text,
	`client_answer_by` text,
	`client_answer_at` integer,
	FOREIGN KEY (`pay_run_id`) REFERENCES `pay_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `issues_run` ON `issues` (`pay_run_id`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`pay_run_id` text,
	`author_name` text NOT NULL,
	`author_role` text NOT NULL,
	`kind` text DEFAULT 'message' NOT NULL,
	`body` text NOT NULL,
	`request_done` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pay_run_id`) REFERENCES `pay_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `pay_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`client_id` text NOT NULL,
	`label` text NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`pay_date` text NOT NULL,
	`data_due_at` integer,
	`approve_by` integer,
	`status` text DEFAULT 'awaiting_data' NOT NULL,
	`source_file_name` text,
	`source_file_key` text,
	`version` integer DEFAULT 0 NOT NULL,
	`lines` text,
	`totals` text,
	`client_stated_gross` text,
	`net_pay` text,
	`pension_total` text,
	`bank_check` text,
	`bank_file_matches_net` integer DEFAULT false NOT NULL,
	`sage_summary` text,
	`reconciliation` text,
	`checklist_manual` text NOT NULL,
	`client_approved_by` text,
	`client_approved_at` integer,
	`sage_file_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `pay_runs_client` ON `pay_runs` (`client_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`client_id` text,
	`password_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email` ON `users` (`email`);