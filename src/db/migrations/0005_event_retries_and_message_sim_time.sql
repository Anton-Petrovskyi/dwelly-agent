ALTER TABLE `case_messages` ADD `sim_ms` integer;--> statement-breakpoint
ALTER TABLE `events` ADD `attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `retry_at` text;