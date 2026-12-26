CREATE TABLE IF NOT EXISTS `room_routines` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `schedule` text NOT NULL,
  `next_run_at` text,
  `enabled` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `room_routine_state` (
  `id` integer PRIMARY KEY NOT NULL CHECK (`id` = 1),
  `revision` integer NOT NULL,
  `checked_at` integer
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `room_routine_requests` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `kind` text NOT NULL,
  `content` text,
  `target_id` text,
  `status` text NOT NULL,
  `reason` text,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  `deadline_at` integer,
  `base_revision` integer,
  `result` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `room_routine_operation_slot` ON `room_routine_requests` ((1)) WHERE `status` IN ('running', 'chat-running');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `room_routine_remove_target` ON `room_routine_requests` (`target_id`) WHERE `kind` = 'remove' AND `status` IN ('running', 'awaiting-chat', 'chat-running');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `room_routine_requests_status` ON `room_routine_requests` (`status`);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `room_routine_refresh_snapshot`
AFTER UPDATE OF `status` ON `room_routine_requests`
WHEN NEW.kind = 'refresh' AND NEW.status = 'succeeded' AND OLD.status <> NEW.status
BEGIN
  SELECT RAISE(ABORT, 'routine snapshot changed')
    WHERE NEW.base_revision <> (SELECT revision FROM room_routine_state WHERE id = 1);
  DELETE FROM room_routines;
  INSERT INTO room_routines (id, name, schedule, next_run_at, enabled, updated_at)
    SELECT json_extract(value, '$.id'), json_extract(value, '$.name'), json_extract(value, '$.schedule'),
           json_extract(value, '$.nextRunAt'), json_extract(value, '$.enabled'), NEW.updated_at
    FROM json_each(NEW.result);
  UPDATE room_routine_state SET revision = revision + 1, checked_at = NEW.updated_at WHERE id = 1;
  UPDATE room_routine_requests SET result = NULL WHERE id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `room_routine_add_snapshot`
AFTER UPDATE OF `status` ON `room_routine_requests`
WHEN NEW.kind = 'add' AND NEW.status = 'succeeded' AND OLD.status <> NEW.status
BEGIN
  SELECT RAISE(ABORT, 'routine id already present')
    WHERE EXISTS (SELECT 1 FROM room_routines WHERE id = json_extract(NEW.result, '$.id'));
  INSERT INTO room_routines (id, name, schedule, next_run_at, enabled, updated_at)
    VALUES (json_extract(NEW.result, '$.id'), json_extract(NEW.result, '$.name'), json_extract(NEW.result, '$.schedule'),
            json_extract(NEW.result, '$.nextRunAt'), json_extract(NEW.result, '$.enabled'), NEW.updated_at);
  UPDATE room_routine_state SET revision = revision + 1 WHERE id = 1;
  UPDATE room_routine_requests SET result = NULL WHERE id = NEW.id;
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `room_routine_remove_snapshot`
AFTER UPDATE OF `status` ON `room_routine_requests`
WHEN NEW.kind = 'remove' AND NEW.status = 'succeeded' AND OLD.status <> NEW.status
BEGIN
  DELETE FROM room_routines WHERE id = NEW.target_id;
  UPDATE room_routine_state SET revision = revision + 1 WHERE id = 1;
END;
--> statement-breakpoint
INSERT OR IGNORE INTO `room_routine_state` (`id`, `revision`) VALUES (1, 0);
