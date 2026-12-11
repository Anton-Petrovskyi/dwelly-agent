CREATE TABLE `intake_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text NOT NULL,
	`actor_id` text,
	`kind` text NOT NULL,
	`sim_ms` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `intake_log_sim_ms_idx` ON `intake_log` (`sim_ms`);--> statement-breakpoint
ALTER TABLE `events` ADD `group_id` text;