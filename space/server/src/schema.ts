import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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

export const roleplayDiagnostics = sqliteTable(
  "roleplay_diagnostics",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sessionId: text("session_id").notNull(),
    revision: integer("revision").notNull(),
    kind: text("kind", { enum: ["sent", "answer", "prompt", "missing"] }).notNull(),
    body: text("body").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("roleplay_diagnostics_session").on(table.sessionId, table.id)],
);

export const roomAttachments = sqliteTable("room_attachments", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["image", "text"] }).notNull(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  bytes: integer("bytes").notNull(),
  width: integer("width"),
  height: integer("height"),
  data: text("data").notNull(),
  thumb: text("thumb"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const roomTurnAttachments = sqliteTable(
  "room_turn_attachments",
  {
    turnId: integer("turn_id")
      .notNull()
      .references(() => roomTurns.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    attachmentId: text("attachment_id")
      .notNull()
      .references(() => roomAttachments.id),
  },
  (table) => [
    primaryKey({ columns: [table.turnId, table.position] }),
    index("room_turn_attachments_attachment_idx").on(table.attachmentId),
  ],
);

export const roomRoutines = sqliteTable("room_routines", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  schedule: text("schedule").notNull(),
  nextRunAt: text("next_run_at"),
  enabled: integer("enabled").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const roomRoutineState = sqliteTable("room_routine_state", {
  id: integer("id").primaryKey(),
  revision: integer("revision").notNull(),
  checkedAt: integer("checked_at"),
});

export const roomRoutineRequests = sqliteTable("room_routine_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["add", "remove", "refresh"] }).notNull(),
  content: text("content"),
  targetId: text("target_id"),
  status: text("status", { enum: ["awaiting-chat", "running", "chat-running", "succeeded", "failed", "cancelled"] }).notNull(),
  reason: text("reason"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  deadlineAt: integer("deadline_at"),
  baseRevision: integer("base_revision"),
  result: text("result"),
});

export const drawingTasks = sqliteTable(
  "drawing_tasks",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: ["guess", "pictures"] }).notNull(),
    roundId: text("round_id").notNull(),
    sequence: integer("sequence").notNull(),
    route: text("route", { enum: ["agent", "inference"] }).notNull(),
    status: text("status", { enum: ["waiting", "answered", "failed", "closed"] }).notNull(),
    attempt: integer("attempt").notNull(),
    strikes: integer("strikes").notNull(),
    picture: text("picture"),
    mime: text("mime"),
    words: text("words"),
    result: text("result"),
    problem: text("problem"),
    askedAt: integer("asked_at").notNull(),
    openedAt: integer("opened_at"),
    answeredAt: integer("answered_at"),
  },
  (table) => [uniqueIndex("drawing_tasks_slot").on(table.roundId, table.kind, table.sequence)],
);

export const drawingRounds = sqliteTable(
  "drawing_rounds",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id").notNull(),
    position: integer("position").notNull(),
    drawer: text("drawer", { enum: ["user", "muse"] }).notNull(),
    word: text("word").notNull(),
    outcome: text("outcome", { enum: ["hit", "miss", "void"] }).notNull(),
    picture: text("picture"),
    pictureSize: integer("picture_size").notNull(),
    guesses: text("guesses").notNull(),
    calls: text("calls").notNull(),
    finishedAt: integer("finished_at").notNull(),
  },
  (table) => [
    uniqueIndex("drawing_rounds_place").on(table.gameId, table.position),
    index("drawing_rounds_finished").on(table.finishedAt),
  ],
);
