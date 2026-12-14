CREATE TABLE `api_token` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`scopes` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	`last_used_at` integer,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_token_token_hash_unique` ON `api_token` (`token_hash`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`actor` text NOT NULL,
	`token_id` text,
	`action` text NOT NULL,
	`target_ids` text DEFAULT '[]' NOT NULL,
	`summary` text NOT NULL,
	FOREIGN KEY (`token_id`) REFERENCES `api_token`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_log_created_at_idx` ON `audit_log` (`created_at`);--> statement-breakpoint
CREATE TABLE `card` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`device_id` text,
	`server_seq` integer NOT NULL,
	`note_id` text NOT NULL,
	`template_id` text,
	`card_ord` integer NOT NULL,
	`deck_id` text NOT NULL,
	`state` integer DEFAULT 0 NOT NULL,
	`due_at` integer DEFAULT 0 NOT NULL,
	`stability` real,
	`stability_fast` real,
	`difficulty` real,
	`step` integer DEFAULT 0 NOT NULL,
	`reps` integer DEFAULT 0 NOT NULL,
	`lapses` integer DEFAULT 0 NOT NULL,
	`last_review_at` integer,
	`suspended` integer DEFAULT false NOT NULL,
	`buried_until` integer,
	`model_version` text DEFAULT 'FSRS-7' NOT NULL,
	FOREIGN KEY (`note_id`) REFERENCES `note`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`deck_id`) REFERENCES `deck`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `card_study_queue_idx` ON `card` (`deck_id`,`suspended`,`state`,`due_at`);--> statement-breakpoint
CREATE INDEX `card_note_id_idx` ON `card` (`note_id`);--> statement-breakpoint
CREATE INDEX `card_server_seq_idx` ON `card` (`server_seq`);--> statement-breakpoint
CREATE TABLE `deck` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`device_id` text,
	`server_seq` integer NOT NULL,
	`group_name` text,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `deck_group_name_idx` ON `deck` (`group_name`);--> statement-breakpoint
CREATE INDEX `deck_server_seq_idx` ON `deck` (`server_seq`);--> statement-breakpoint
CREATE TABLE `device` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`user_agent` text,
	`last_sync_at` integer,
	`last_server_seq` integer DEFAULT 0 NOT NULL,
	`last_applied_seq` integer DEFAULT 0 NOT NULL,
	`clock_offset_ms` integer DEFAULT 0 NOT NULL,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE TABLE `import_job` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`filename` text NOT NULL,
	`options` text NOT NULL,
	`status` text NOT NULL,
	`summary` text NOT NULL,
	`error_rows` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `media` (
	`sha256` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`device_id` text,
	`server_seq` integer NOT NULL,
	`original_filename` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `media_server_seq_idx` ON `media` (`server_seq`);--> statement-breakpoint
CREATE TABLE `note` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`device_id` text,
	`server_seq` integer NOT NULL,
	`deck_id` text NOT NULL,
	`notetype` text NOT NULL,
	`version_id` text NOT NULL,
	`fields` text DEFAULT '{}' NOT NULL,
	`sort_text` text DEFAULT '' NOT NULL,
	`checksum` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`source` text DEFAULT 'ui' NOT NULL,
	`source_ref` text,
	FOREIGN KEY (`deck_id`) REFERENCES `deck`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`notetype`,`version_id`) REFERENCES `note_type_version`(`type_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `note_deck_id_idx` ON `note` (`deck_id`);--> statement-breakpoint
CREATE INDEX `note_notetype_checksum_idx` ON `note` (`notetype`,`checksum`);--> statement-breakpoint
CREATE INDEX `note_status_idx` ON `note` (`status`);--> statement-breakpoint
CREATE INDEX `note_server_seq_idx` ON `note` (`server_seq`);--> statement-breakpoint
CREATE TABLE `note_tag` (
	`note_id` text NOT NULL,
	`tag` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`device_id` text,
	`server_seq` integer NOT NULL,
	PRIMARY KEY(`note_id`, `tag`),
	FOREIGN KEY (`note_id`) REFERENCES `note`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `note_tag_tag_idx` ON `note_tag` (`tag`);--> statement-breakpoint
CREATE INDEX `note_tag_server_seq_idx` ON `note_tag` (`server_seq`);--> statement-breakpoint
CREATE TABLE `note_type` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`device_id` text,
	`server_seq` integer NOT NULL,
	`name` text NOT NULL,
	`current_version_id` text,
	`archived_at` integer
);
--> statement-breakpoint
CREATE INDEX `note_type_server_seq_idx` ON `note_type` (`server_seq`);--> statement-breakpoint
CREATE TABLE `note_type_version` (
	`id` text PRIMARY KEY NOT NULL,
	`type_id` text NOT NULL,
	`parent_id` text,
	`definition` text NOT NULL,
	`created_at` integer NOT NULL,
	`device_id` text,
	`server_seq` integer NOT NULL,
	FOREIGN KEY (`type_id`) REFERENCES `note_type`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `note_type_version_type_id_id_unique` ON `note_type_version` (`type_id`,`id`);--> statement-breakpoint
CREATE INDEX `note_type_version_type_id_idx` ON `note_type_version` (`type_id`);--> statement-breakpoint
CREATE INDEX `note_type_version_server_seq_idx` ON `note_type_version` (`server_seq`);--> statement-breakpoint
CREATE TABLE `review_log` (
	`id` text PRIMARY KEY NOT NULL,
	`card_id` text NOT NULL,
	`kind` text NOT NULL,
	`rating` integer NOT NULL,
	`review_time` integer NOT NULL,
	`state_before` integer NOT NULL,
	`due_before` integer NOT NULL,
	`last_review_before` integer,
	`stability_before` real,
	`stability_fast_before` real,
	`difficulty_before` real,
	`step_before` integer NOT NULL,
	`reps_before` integer NOT NULL,
	`lapses_before` integer NOT NULL,
	`duration_ms` integer NOT NULL,
	`device_id` text NOT NULL,
	`device_seq` integer NOT NULL,
	`server_seq` integer NOT NULL,
	`server_received_at` integer NOT NULL,
	`model_version` text NOT NULL,
	`weights_version` integer NOT NULL,
	`buried_card_ids` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_log_device_seq_unique` ON `review_log` (`device_id`,`device_seq`);--> statement-breakpoint
CREATE INDEX `review_log_card_id_review_time_idx` ON `review_log` (`card_id`,`review_time`);--> statement-breakpoint
CREATE INDEX `review_log_server_seq_idx` ON `review_log` (`server_seq`);--> statement-breakpoint
CREATE TABLE `review_undo` (
	`id` text PRIMARY KEY NOT NULL,
	`review_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`device_id` text NOT NULL,
	`device_seq` integer NOT NULL,
	`server_seq` integer NOT NULL,
	FOREIGN KEY (`review_id`) REFERENCES `review_log`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_undo_device_seq_unique` ON `review_undo` (`device_id`,`device_seq`);--> statement-breakpoint
CREATE INDEX `review_undo_review_id_idx` ON `review_undo` (`review_id`);--> statement-breakpoint
CREATE INDEX `review_undo_server_seq_idx` ON `review_undo` (`server_seq`);--> statement-breakpoint
CREATE TABLE `schema_rejection` (
	`device_id` text NOT NULL,
	`device_seq` integer NOT NULL,
	`note_id` text,
	`reason` text NOT NULL,
	`server_version_id` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`device_id`, `device_seq`),
	FOREIGN KEY (`device_id`) REFERENCES `device`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `server_sync_state` (
	`id` text PRIMARY KEY NOT NULL,
	`last_seq` integer DEFAULT 0 NOT NULL,
	`purged_through_seq` integer DEFAULT 0 NOT NULL,
	`epoch` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`device_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	FOREIGN KEY (`device_id`) REFERENCES `device`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_hash_unique` ON `session` (`token_hash`);--> statement-breakpoint
CREATE INDEX `session_device_id_idx` ON `session` (`device_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`device_id` text,
	`server_seq` integer NOT NULL,
	`timezone` text DEFAULT 'Asia/Tokyo' NOT NULL,
	`day_start_hour` integer DEFAULT 4 NOT NULL,
	`theme` text DEFAULT 'system' NOT NULL,
	`mcp_notes_as_draft` integer DEFAULT true NOT NULL,
	`desired_retention` real DEFAULT 0.9 NOT NULL,
	`learning_steps` text DEFAULT '1m 10m' NOT NULL,
	`relearning_steps` text DEFAULT '10m' NOT NULL,
	`maximum_interval` integer DEFAULT 36500 NOT NULL,
	`enable_fuzz` integer DEFAULT true NOT NULL,
	`new_per_day` integer DEFAULT 20 NOT NULL,
	`reviews_per_day` integer DEFAULT 200 NOT NULL,
	`bury_siblings` integer DEFAULT true NOT NULL,
	`leech_threshold` integer DEFAULT 8 NOT NULL,
	`leech_action` text DEFAULT 'tag_and_suspend' NOT NULL,
	`model` text DEFAULT 'FSRS-7' NOT NULL,
	`weights` text DEFAULT '[]' NOT NULL,
	`weights_version` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `settings_server_seq_idx` ON `settings` (`server_seq`);