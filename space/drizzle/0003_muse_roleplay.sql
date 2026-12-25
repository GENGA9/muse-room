CREATE TABLE IF NOT EXISTS roleplay_sessions (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  json TEXT NOT NULL,
  world_id TEXT NOT NULL,
  world_name TEXT NOT NULL,
  title TEXT NOT NULL,
  turn_count INTEGER NOT NULL,
  last_line TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS roleplay_worlds (
  id TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  summary TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
