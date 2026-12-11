CREATE TABLE `landlord_caps` (
	`landlord_id` text PRIMARY KEY NOT NULL,
	`cap_gbp` real NOT NULL,
	`set_by_event_id` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `timers` ADD `subject` text;--> statement-breakpoint
ALTER TABLE `work_orders` ADD `proposed_slot` text;