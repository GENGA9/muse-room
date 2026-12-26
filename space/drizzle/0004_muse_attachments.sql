CREATE TABLE IF NOT EXISTS room_attachments (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  data TEXT NOT NULL,
  thumb TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS room_turn_attachments (
  turn_id INTEGER NOT NULL REFERENCES room_turns(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  attachment_id TEXT NOT NULL REFERENCES room_attachments(id),
  PRIMARY KEY (turn_id, position)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS room_turn_attachments_attachment_idx ON room_turn_attachments (attachment_id);
