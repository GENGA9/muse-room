CREATE TABLE IF NOT EXISTS room_turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_message_id TEXT UNIQUE,
  user_text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  dispatched INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  replied_at INTEGER,
  error TEXT
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS room_turn_segments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  turn_id INTEGER NOT NULL REFERENCES room_turns(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  text TEXT NOT NULL,
  display TEXT NOT NULL,
  expression TEXT NOT NULL DEFAULT 'normal',
  motion TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(turn_id, seq)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS room_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
