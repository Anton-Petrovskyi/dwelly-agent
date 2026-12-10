CREATE TABLE `agent_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cases` (
	`id` text PRIMARY KEY NOT NULL,
	`world_case_id` text,
	`title` text NOT NULL,
	`urgency` text NOT NULL,
	`status` text NOT NULL,
	`stage` text NOT NULL,
	`property_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cases_world_case_id_unique` ON `cases` (`world_case_id`);--> statement-breakpoint
CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text NOT NULL,
	`actor_role` text NOT NULL,
	`case_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`cursor` integer NOT NULL,
	`type` text NOT NULL,
	`channel` text NOT NULL,
	`actor_id` text,
	`actor_role` text,
	`actor_name` text,
	`sim_ms` integer NOT NULL,
	`occurred_at` text NOT NULL,
	`payload` text NOT NULL,
	`received_at` text NOT NULL,
	`processed_at` text,
	`outcome` text
);
--> statement-breakpoint
CREATE TABLE `outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`idempotency_key` text NOT NULL,
	`kind` text NOT NULL,
	`case_id` text,
	`caused_by_event_id` text,
	`request` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` text,
	`response_status` integer,
	`response_body` text,
	`error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `outbox_idempotency_key_unique` ON `outbox` (`idempotency_key`);--> statement-breakpoint
CREATE TABLE `traces` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text,
	`case_id` text,
	`step` text NOT NULL,
	`data` text NOT NULL,
	`sim_ms` integer,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `traces_event_id_idx` ON `traces` (`event_id`);--> statement-breakpoint
CREATE INDEX `traces_case_id_idx` ON `traces` (`case_id`);--> statement-breakpoint
CREATE TABLE `work_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`world_work_order_id` text,
	`case_id` text NOT NULL,
	`contractor_id` text NOT NULL,
	`status` text NOT NULL,
	`slot` text,
	`cost_estimate_gbp` real,
	`landlord_approved` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `work_orders_world_work_order_id_unique` ON `work_orders` (`world_work_order_id`);