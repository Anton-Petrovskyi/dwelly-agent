CREATE TABLE `case_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`stage` text NOT NULL,
	`purpose` text NOT NULL,
	`proactive` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `cases` ADD `opened_by_event_id` text;--> statement-breakpoint
ALTER TABLE `cases` ADD `needs_attention` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `cases_opened_by_event_id_unique` ON `cases` (`opened_by_event_id`);--> statement-breakpoint
ALTER TABLE `events` ADD `case_id` text;