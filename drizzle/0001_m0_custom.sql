-- Custom M0 objects that Drizzle's schema DSL cannot express (B 1절, B 3절, I 4절).

-- deck: same-group name uniqueness, case-insensitive, ignoring tombstones.
CREATE UNIQUE INDEX `deck_group_name_lower_name_unique`
  ON `deck` (COALESCE(`group_name`, ''), lower(`name`))
  WHERE `deleted_at` IS NULL;
--> statement-breakpoint
-- card: one card per custom template; built-in cards use card_ord and null template_id.
CREATE UNIQUE INDEX `card_note_template_unique`
  ON `card` (`note_id`, `template_id`)
  WHERE `template_id` IS NOT NULL;
--> statement-breakpoint
-- Server-only derived search index (E 2절, I 4절). Not synced, no server_seq.
CREATE VIRTUAL TABLE `note_fts` USING fts5(
  `note_id` UNINDEXED,
  `body`,
  tokenize = 'trigram'
);
