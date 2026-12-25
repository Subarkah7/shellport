CREATE TABLE `sync_applying` (
	`entity_type` text NOT NULL,
	`entity_key` text NOT NULL,
	PRIMARY KEY(`entity_type`, `entity_key`)
);
--> statement-breakpoint
CREATE TABLE `sync_changes` (
	`entity_type` text NOT NULL,
	`entity_key` text NOT NULL,
	`op` text NOT NULL,
	`changed_at` integer NOT NULL,
	PRIMARY KEY(`entity_type`, `entity_key`)
);
--> statement-breakpoint
CREATE TABLE `sync_conflicts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_type` text NOT NULL,
	`entity_key` text NOT NULL,
	`loser` text NOT NULL,
	`payload_enc` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_records` (
	`entity_type` text NOT NULL,
	`entity_key` text NOT NULL,
	`rev` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted` integer NOT NULL,
	PRIMARY KEY(`entity_type`, `entity_key`)
);
--> statement-breakpoint
CREATE TABLE `sync_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL,
	`last_sync_at` integer
);
--> statement-breakpoint
ALTER TABLE `groups` ADD `updated_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `hosts` ADD `pending_refs` text;--> statement-breakpoint
ALTER TABLE `known_hosts` ADD `updated_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `port_forwards` ADD `updated_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `snippets` ADD `updated_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `ssh_keys` ADD `sync_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `ssh_keys` ADD `updated_at` integer DEFAULT 0 NOT NULL;