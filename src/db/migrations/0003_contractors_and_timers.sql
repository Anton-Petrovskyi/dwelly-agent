CREATE TABLE `timers` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`kind` text NOT NULL,
	`actor_id` text NOT NULL,
	`work_order_id` text,
	`round` integer NOT NULL,
	`wait_ms` integer NOT NULL,
	`due_sim_ms` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `timers_status_due_idx` ON `timers` (`status`,`due_sim_ms`);--> statement-breakpoint
ALTER TABLE `cases` ADD `job` text;