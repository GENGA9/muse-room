CREATE TABLE IF NOT EXISTS `roleplay_diagnostics` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `session_id` text NOT NULL,
  `revision` integer NOT NULL,
  `kind` text NOT NULL,
  `body` text NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `roleplay_diagnostics_session` ON `roleplay_diagnostics` (`session_id`, `id`);
