import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const roomTurns = sqliteTable("room_turns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  clientMessageId: text("client_message_id").unique(),
  userText: text("user_text").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  dispatched: integer("dispatched").notNull().default(0),
  done: integer("done").notNull().default(0),
  repliedAt: integer("replied_at", { mode: "timestamp_ms" }),
  error: text("error"),
});

export const roomTurnSegments = sqliteTable(
  "room_turn_segments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    turnId: integer("turn_id")
      .notNull()
      .references(() => roomTurns.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    text: text("text").notNull(),
    display: text("display").notNull(),
    expression: text("expression").notNull().default("normal"),
    motion: text("motion"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [uniqueIndex("room_turn_segments_turn_seq_idx").on(table.turnId, table.seq)],
);

export const roomSettings = sqliteTable("room_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const roleplaySessions = sqliteTable("roleplay_sessions", {
  id: text("id").primaryKey(),
  revision: integer("revision").notNull(),
  json: text("json").notNull(),
  worldId: text("world_id").notNull(),
  worldName: text("world_name").notNull(),
  title: text("title").notNull(),
  turnCount: integer("turn_count").notNull(),
  lastLine: text("last_line").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const roleplayWorlds = sqliteTable("roleplay_worlds", {
  id: text("id").primaryKey(),
  json: text("json").notNull(),
  summary: text("summary").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});
