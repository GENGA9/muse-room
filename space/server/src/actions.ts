import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { contracts } from "@space/privileged";
import {
  assertSendable,
  attachmentActions,
  attachmentIdSchema,
  type AttachmentInfo,
  attachmentInfoSchema,
  attachmentsOfTurn,
  attachmentsOfTurns,
  linkAttachments,
  MAX_TURN_ATTACHMENTS,
} from "./attachments";
import { drawingActions } from "./drawing-actions";
import { roleplayActions } from "./roleplay-actions";
import { addedCardActions } from "./roleplay-added-cards";
import { routineActions } from "./routines";
import * as schema from "./schema";
import {
  buildReplyPrompt,
  buildWarmVoicePrompt,
  normalizeExpression,
  normalizeMotion,
  ROOM_EXPRESSIONS,
  ROOM_MOTIONS,
} from "./prompt";

const HISTORY_TURNS = 10;
const STATE_TURN_LIMIT = 40;
const WARM_AFTER_MS = 10 * 60_000;
const VOICE_READY_TRUST_MS = 6 * 60 * 60_000;
const VOICE_STARTING_TRUST_MS = 5 * 60_000;
const VOICE_WAKE_RETRY_MS = 30_000;
const VOICE_WAKE_TRIES = 3;
const VOICE_WAKE_KEY = "voiceWake";
const VOICE_CONFIRMED_KEY = "voiceConfirmedAt";
const DEDUPE_WINDOW_MS = 15_000;
const TURN_WAKE_LEASE_MS = 30_000;
const NOT_SENT = 0;
const SENT = 1;
const SEEN_SAVE_TRIES = 20;

const segmentInputSchema = z.object({
  seq: z.number().int().min(1).max(32).optional(),
  text: z.string().trim().min(1).max(300),
  display: z.string().trim().min(1).max(400),
  expression: z.string().optional(),
  motion: z.string().nullable().optional(),
});

const segmentOutputSchema = z.object({
  seq: z.number().int(),
  text: z.string(),
  display: z.string(),
  expression: z.string(),
  motion: z.string().nullable(),
});

const turnOutputSchema = z.object({
  id: z.number().int(),
  userText: z.string(),
  createdAt: z.string(),
  dispatched: z.boolean(),
  done: z.boolean(),
  repliedAt: z.string().nullable(),
  lastSegmentAt: z.string().nullable(),
  observedAt: z.number().int(),
  error: z.string().nullable(),
  segments: z.array(segmentOutputSchema),
  attachments: z.array(attachmentInfoSchema).optional(),
});

const usageSampleSchema = z.object({
  at: z.number(),
  used: z.number(),
  resetsAt: z.number().nullable(),
});

const usageStateSchema = z.object({
  supported: z.boolean(),
  used: z.number().nullable(),
  resetsAt: z.number().nullable(),
  resetsLabel: z.string().nullable(),
  readAt: z.number().nullable(),
  problem: z.string().nullable(),
  reading: z.boolean(),
  refreshableAt: z.number(),
  now: z.number(),
  samples: z.array(usageSampleSchema),
});

const maidFields = {
  id: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/),
  name: z.string().trim().min(1).max(40),
  revision: z.string().regex(/^[0-9a-f]{16}$/),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  face: z.object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0).max(1),
    h: z.number().min(0).max(1),
  }),
  credit: z.object({
    source: z.string().nullable().optional(),
    author: z.string().nullable().optional(),
  }).nullable().optional(),
};
const maidSchema = z.object(maidFields);

const maidClipsSchema = z.object({
  pictures: z.string().regex(/^[0-9a-f]{16}$/),
  area: z.string().regex(/^(?:figure|upper|face|(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)(?:,(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)){3})$/),
});

const maidClipSchema = z.object({
  revision: z.string().regex(/^[0-9a-f]{16}$/),
  loop: z.boolean(),
  bytes: z.number().int().positive(),
});

const listedMaidSchema = z.object({
  id: z.string(),
  name: z.string(),
  revision: z.string(),
  width: z.number(),
  height: z.number(),
  face: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
  source: z.string().nullable(),
  author: z.string().nullable(),
  scenes: z.array(z.string()),
  clipArea: z.string(),
  clips: z.array(z.object({ scene: z.string(), revision: z.string(), loop: z.boolean(), bytes: z.number() })),
});

const brokenMaidSchema = z.object({
  id: z.string(),
  reason: z.string(),
});

interface ListedMaid {
  id: string;
  name: string;
  revision: string;
  width: number;
  height: number;
  face: { x: number; y: number; w: number; h: number };
  source: string | null;
  author: string | null;
  scenes: string[];
  clipArea: string;
  clips: ListedClip[];
}

interface ListedClip {
  scene: string;
  revision: string;
  loop: boolean;
  bytes: number;
}

interface BrokenMaid {
  id: string;
  reason: string;
}

interface MaidFiles {
  id: string;
  json: string | null;
  files: string[];
  clipsJson: string | null;
  clipFiles: string[];
}

const REQUIRED_MAID_SCENES = ["normal", "smile", "shy", "surprised", "sad", "angry"] as const;
const MAID_CLIP_SCENES = [...REQUIRED_MAID_SCENES, "talk"] as const;
const NO_CLIPS: Pick<ListedMaid, "clipArea" | "clips"> = { clipArea: "figure", clips: [] };

type TurnRow = typeof schema.roomTurns.$inferSelect;
type SegmentRow = typeof schema.roomTurnSegments.$inferSelect;
type SettingRow = typeof schema.roomSettings.$inferSelect;

interface Sentence {
  text: string;
  display: string;
  expression: string;
  motion: string | null;
}

interface VoiceWake {
  nextAt: number;
  failures: number;
}

const voiceWakeSchema = z.object({
  nextAt: z.number(),
  failures: z.number().int(),
});

function toSegment(row: SegmentRow) {
  return {
    seq: row.seq,
    text: row.text,
    display: row.display,
    expression: normalizeExpression(row.expression),
    motion: normalizeMotion(row.motion),
  };
}

function isBeingSent(row: TurnRow): boolean {
  const remaining = row.dispatched - Date.now();
  return row.dispatched !== SENT && remaining > 0 && remaining <= TURN_WAKE_LEASE_MS;
}

function toTurn(row: TurnRow, segments: readonly SegmentRow[], attachments: AttachmentInfo[] = []) {
  const ordered = [...segments].sort((a, b) => a.seq - b.seq).map(toSegment);
  return {
    id: row.id,
    userText: row.userText,
    createdAt: row.createdAt.toISOString(),
    dispatched: row.dispatched === SENT || isBeingSent(row),
    done: row.done === 1,
    repliedAt: row.repliedAt ? row.repliedAt.toISOString() : null,
    lastSegmentAt: segments.length ? new Date(Math.max(...segments.map(({ createdAt }) => createdAt.getTime()))).toISOString() : null,
    observedAt: Date.now(),
    error: row.error,
    segments: ordered,
    attachments: attachments.length > 0 ? attachments : undefined,
  };
}

const SETTING_KEYS = [
  "voice",
  "scene",
  "maid",
  "usage",
  "reactions",
  "chat-seen",
  "notices",
  "todos",
  "windows:desktop",
  "windows:mobile",
  "dialogue-tucked:desktop",
  "dialogue-tucked:mobile",
  "text-size:desktop",
  "text-size:mobile",
  "music:desktop",
  "music:mobile",
] as const;

type SettingKey = (typeof SETTING_KEYS)[number];

const SETTING_MAX_LENGTH: Readonly<Record<SettingKey, number>> = {
  voice: 120,
  scene: 40,
  maid: 160,
  usage: 120,
  reactions: 160,
  "chat-seen": 40,
  notices: 16_384,
  todos: 200_000,
  "windows:desktop": 4_096,
  "windows:mobile": 4_096,
  "dialogue-tucked:desktop": 16,
  "dialogue-tucked:mobile": 16,
  "text-size:desktop": 16,
  "text-size:mobile": 16,
  "music:desktop": 48,
  "music:mobile": 48,
};

const MAX_SETTING_VALUE_LENGTH = Math.max(...Object.values(SETTING_MAX_LENGTH));

function isVoiceOff(value: string | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed === "off") return true;
  if (trimmed === "on") return false;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return typeof parsed === "object" && parsed !== null && (parsed as { on?: unknown }).on === false;
  } catch {
    return false;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emptyUsageState(now: number) {
  return {
    supported: false,
    used: null,
    resetsAt: null,
    resetsLabel: null,
    readAt: null,
    problem: null,
    reading: false,
    refreshableAt: now,
    now,
    samples: [],
  };
}

function parseUsageJson(raw: string | null, now: number) {
  if (!raw) return emptyUsageState(now);
  try {
    const parsed = usageStateSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return emptyUsageState(now);
    const data = parsed.data;
    const expired = data.resetsAt !== null && now >= data.resetsAt && (data.readAt ?? 0) < data.resetsAt;
    return {
      ...data,
      used: expired ? null : data.used,
      problem: expired ? "expired" : data.problem,
      now,
    };
  } catch {
    return emptyUsageState(now);
  }
}

function parseMaidClips(pictures: string, json: string | null, files: readonly string[]): Pick<ListedMaid, "clipArea" | "clips"> {
  if (json === null) return NO_CLIPS;
  try {
    const written = JSON.parse(json);
    const parsed = maidClipsSchema.safeParse(written);
    if (!parsed.success || parsed.data.pictures !== pictures) return NO_CLIPS;
    const clips = MAID_CLIP_SCENES.flatMap((scene) => {
      const clip = maidClipSchema.safeParse(written.clips?.[scene]);
      if (!clip.success || !files.includes(`${scene}-${clip.data.revision}.mp4`)) return [];
      const { revision, loop, bytes } = clip.data;
      return [{ scene, revision, loop, bytes }];
    });
    return { clipArea: parsed.data.area, clips };
  } catch {
    return NO_CLIPS;
  }
}

function parseMaid({ id, json, files, clipsJson, clipFiles }: MaidFiles): { maid: ListedMaid } | { broken: BrokenMaid } {
  const refuse = (reason: string) => ({ broken: { id, reason } });
  let written;
  try {
    written = JSON.parse(json ?? "");
  } catch {
    return refuse("maid.json을 읽을 수 없습니다.");
  }
  const parsed = maidSchema.safeParse(written);
  if (!parsed.success) {
    const wrong = Object.entries(maidFields).filter(([field, rule]) => !rule.safeParse(written?.[field]).success);
    return refuse(`maid.json의 내용이 맞지 않습니다: ${wrong.map(([field]) => field).join(", ")}`);
  }
  if (parsed.data.id !== id) return refuse(`maid.json의 id(${parsed.data.id})가 폴더 이름과 다릅니다.`);
  const { name, revision, width, height, face, credit } = parsed.data;
  const scenes = files.map((file) => file.slice(0, file.indexOf(".")));
  const missing = REQUIRED_MAID_SCENES.filter((scene) => !scenes.includes(scene));
  if (missing.length > 0) return refuse(`필수 그림이 빠졌습니다: ${missing.join(", ")}`);
  return { maid: { id, name, revision, width, height, face, source: credit?.source ?? null, author: credit?.author ?? null, scenes, ...parseMaidClips(revision, clipsJson, clipFiles) } };
}

async function groupSegmentsByTurn(
  ctx: Ctx,
  turnIds: number[],
): Promise<Map<number, SegmentRow[]>> {
  const db = ctx.db<typeof schema>();
  const grouped = new Map<number, SegmentRow[]>();
  if (turnIds.length === 0) return grouped;
  const rows = await db
    .select()
    .from(schema.roomTurnSegments)
    .where(inArray(schema.roomTurnSegments.turnId, turnIds))
    .orderBy(asc(schema.roomTurnSegments.seq));
  for (const row of rows) {
    const list = grouped.get(row.turnId);
    if (list) list.push(row);
    else grouped.set(row.turnId, [row]);
  }
  return grouped;
}

async function readTurn(ctx: Ctx, turnId: number): Promise<TurnRow | undefined> {
  const db = ctx.db<typeof schema>();
  const [turn] = await db.select().from(schema.roomTurns).where(eq(schema.roomTurns.id, turnId)).limit(1);
  return turn;
}

async function readTurnOfMessage(ctx: Ctx, clientMessageId: string): Promise<TurnRow | undefined> {
  const db = ctx.db<typeof schema>();
  const [turn] = await db
    .select()
    .from(schema.roomTurns)
    .where(eq(schema.roomTurns.clientMessageId, clientMessageId))
    .limit(1);
  return turn;
}

async function readSegments(ctx: Ctx, turnId: number): Promise<SegmentRow[]> {
  const db = ctx.db<typeof schema>();
  return db
    .select()
    .from(schema.roomTurnSegments)
    .where(eq(schema.roomTurnSegments.turnId, turnId))
    .orderBy(asc(schema.roomTurnSegments.seq));
}

async function readSetting(ctx: Ctx, key: string): Promise<string | undefined> {
  const db = ctx.db<typeof schema>();
  const [row] = await db.select().from(schema.roomSettings).where(eq(schema.roomSettings.key, key)).limit(1);
  return row?.value;
}

async function writeSetting(ctx: Ctx, key: string, value: string): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db
    .insert(schema.roomSettings)
    .values({ key, value })
    .onConflictDoUpdate({
      target: schema.roomSettings.key,
      set: { value },
    });
}

async function replaceSetting(ctx: Ctx, key: string, before: string | undefined, value: string): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  if (before !== undefined) {
    const changed = await db
      .update(schema.roomSettings)
      .set({ value })
      .where(and(eq(schema.roomSettings.key, key), eq(schema.roomSettings.value, before)))
      .returning();
    return changed.length === 1;
  }
  try {
    await db.insert(schema.roomSettings).values({ key, value });
    return true;
  } catch (error) {
    if ((await readSetting(ctx, key)) === undefined) throw error;
    return false;
  }
}

async function moveSeenForward(ctx: Ctx, value: string): Promise<void> {
  const seen = Number(value);
  if (!value.trim() || !Number.isFinite(seen)) throw new Error("읽음 위치는 숫자여야 합니다.");
  for (let attempt = 0; attempt < SEEN_SAVE_TRIES; attempt++) {
    const before = await readSetting(ctx, "chat-seen");
    if (before !== undefined && Number(before) >= seen) return;
    if (await replaceSetting(ctx, "chat-seen", before, value)) return;
  }
  throw new Error("읽음 위치를 저장하지 못했습니다.");
}

async function storeMessage(
  ctx: Ctx,
  text: string,
  clientMessageId: string | undefined,
): Promise<{ turn: TurnRow; created: boolean }> {
  const db = ctx.db<typeof schema>();
  try {
    const [turn] = await db
      .insert(schema.roomTurns)
      .values({
        clientMessageId: clientMessageId ?? null,
        userText: text,
        createdAt: new Date(),
        dispatched: NOT_SENT,
        done: 0,
      })
      .returning();
    if (!turn) throw new Error("말을 저장하지 못했습니다.");
    return { turn, created: true };
  } catch (error) {
    const turn = clientMessageId ? await readTurnOfMessage(ctx, clientMessageId) : undefined;
    if (!turn) throw error;
    return { turn, created: false };
  }
}

async function replyPromptFor(ctx: Ctx, turn: TurnRow): Promise<string> {
  const recent: TurnRow[] = await ctx
    .db<typeof schema>()
    .select()
    .from(schema.roomTurns)
    .orderBy(desc(schema.roomTurns.id))
    .limit(STATE_TURN_LIMIT);
  const history = recent.filter(({ id }) => id < turn.id).slice(0, HISTORY_TURNS).reverse();
  const segments = await groupSegmentsByTurn(
    ctx,
    history.map(({ id }) => id),
  );
  const attachments = await attachmentsOfTurns(ctx, [turn.id, ...history.map(({ id }) => id)]);
  return buildReplyPrompt({
    turnId: turn.id,
    userText: turn.userText,
    attachments: attachments.get(turn.id) ?? [],
    history: history.map(({ id, userText }) => ({
      userText,
      segments: (segments.get(id) ?? []).map(({ seq, display, text }) => ({ seq, display, text })),
      attachments: attachments.get(id) ?? [],
    })),
  });
}

function needsWake(turn: TurnRow): boolean {
  return turn.dispatched !== SENT && !isBeingSent(turn) && turn.done === 0 && turn.repliedAt === null && turn.error === null;
}

async function wakeForTurn(ctx: Ctx, turn: TurnRow): Promise<TurnRow> {
  const db = ctx.db<typeof schema>();
  const prompt = await replyPromptFor(ctx, turn);
  const leaseUntil = Date.now() + TURN_WAKE_LEASE_MS;
  const claimed = await db
    .update(schema.roomTurns)
    .set({ dispatched: leaseUntil })
    .where(and(eq(schema.roomTurns.id, turn.id), eq(schema.roomTurns.dispatched, turn.dispatched)))
    .returning();
  if (claimed.length === 1) {
    let error: string | null = null;
    try {
      const result = await ctx.agent.spawnTask(prompt, {
        expectsAction: "saveReply",
        allowParallel: true,
        dedupeKey: `muse-room-turn-${turn.id}`,
      });
      if (!result.ok) error = result.error ?? "뮤즈를 깨우지 못했습니다.";
    } catch (err) {
      error = errorMessage(err);
    }
    await db
      .update(schema.roomTurns)
      .set({ dispatched: error === null ? SENT : NOT_SENT, error })
      .where(and(eq(schema.roomTurns.id, turn.id), eq(schema.roomTurns.dispatched, leaseUntil)));
  }
  return (await readTurn(ctx, turn.id)) ?? turn;
}

async function deliverTurn(ctx: Ctx, stored: TurnRow, attachmentIds: readonly string[]) {
  if (!needsWake(stored)) return showTurn(ctx, stored);
  await linkAttachments(ctx, stored.id, attachmentIds);
  return showTurn(ctx, await wakeForTurn(ctx, stored));
}

async function showTurn(ctx: Ctx, turn: TurnRow) {
  return toTurn(turn, await readSegments(ctx, turn.id), await attachmentsOfTurn(ctx, turn.id));
}

async function carriesSame(ctx: Ctx, turn: TurnRow, attachmentIds: readonly string[]): Promise<boolean> {
  const carried = await attachmentsOfTurn(ctx, turn.id);
  return carried.length === attachmentIds.length && carried.every(({ id }, index) => id === attachmentIds[index]);
}

function sameSentence(row: SegmentRow, sentence: Sentence | undefined): boolean {
  return sentence !== undefined && row.text === sentence.text && row.display === sentence.display;
}

function numberToContinueFrom(stored: readonly SegmentRow[], sentences: readonly Sentence[], nextNumber: number): number {
  const resent = stored.find((_row, start) => {
    const tail = stored.slice(start);
    return tail.length <= sentences.length && tail.every((row, offset) => sameSentence(row, sentences[offset]));
  });
  return resent?.seq ?? nextNumber;
}

async function readSentence(ctx: Ctx, turnId: number, seq: number): Promise<SegmentRow | undefined> {
  const db = ctx.db<typeof schema>();
  const [row] = await db
    .select()
    .from(schema.roomTurnSegments)
    .where(and(eq(schema.roomTurnSegments.turnId, turnId), eq(schema.roomTurnSegments.seq, seq)))
    .limit(1);
  return row;
}

async function storeAtFreeNumber(
  ctx: Ctx,
  turnId: number,
  sentence: Sentence,
  from: number,
  reserved: ReadonlySet<number>,
): Promise<number> {
  const db = ctx.db<typeof schema>();
  for (let seq = from; ; seq++) {
    if (reserved.has(seq)) continue;
    let occupant = await readSentence(ctx, turnId, seq);
    if (!occupant) {
      try {
        await db.insert(schema.roomTurnSegments).values({ turnId, seq, ...sentence, createdAt: new Date() });
        return seq;
      } catch (error) {
        occupant = await readSentence(ctx, turnId, seq);
        if (!occupant) throw error;
      }
    }
    if (sameSentence(occupant, sentence)) return seq;
  }
}

function parseVoiceWake(raw: string | undefined, now: number): VoiceWake {
  const neverTried = { nextAt: 0, failures: 0 };
  try {
    const parsed = voiceWakeSchema.safeParse(JSON.parse(raw ?? ""));
    return parsed.success && parsed.data.nextAt <= now + WARM_AFTER_MS ? parsed.data : neverTried;
  } catch {
    return neverTried;
  }
}

function isVoiceUnderway(json: string | null, confirmedAt: number, now: number): boolean {
  if (json === null) return false;
  try {
    const { state, at } = JSON.parse(json) as { state?: unknown; at?: unknown };
    const within = (moment: number, trustMs: number) => moment <= now && now - moment < trustMs;
    const statedAt = Date.parse(String(at));
    if (state === "starting") return within(statedAt, VOICE_STARTING_TRUST_MS);
    return state === "ready" && [statedAt, confirmedAt].some((moment) => within(moment, VOICE_READY_TRUST_MS));
  } catch {
    return false;
  }
}

async function readVoiceStatus(ctx: Ctx): Promise<string | null> {
  try {
    return (await ctx.executePrivileged(contracts.readVoiceStatus, {})).json;
  } catch {
    return null;
  }
}

async function wakeForVoice(ctx: Ctx, before: string | undefined, now: number): Promise<boolean> {
  const { nextAt, failures } = parseVoiceWake(before, now);
  if (now < nextAt) return false;
  const claim = JSON.stringify({ nextAt: now + WARM_AFTER_MS, failures: 0 });
  if (!(await replaceSetting(ctx, VOICE_WAKE_KEY, before, claim))) return false;
  let started = false;
  try {
    const result = await ctx.agent.spawnTask(buildWarmVoicePrompt(), {
      expectsAction: "voiceReady",
      allowParallel: true,
      dedupeKey: `muse-room-warm-${now}`,
    });
    started = result.ok;
  } finally {
    if (!started && failures + 1 < VOICE_WAKE_TRIES) {
      const retry = JSON.stringify({ nextAt: now + VOICE_WAKE_RETRY_MS, failures: failures + 1 });
      await replaceSetting(ctx, VOICE_WAKE_KEY, claim, retry);
    }
  }
  return started;
}

export const Actions = {
  ...roleplayActions,
  ...addedCardActions,
  ...attachmentActions,
  ...routineActions,
  ...drawingActions,

  getRoomState: defineAction({
    description: "뮤즈 룸의 최근 대화 내역과 저장된 설정을 반환합니다.",
    request: z.object({}),
    response: z.object({
      turns: z.array(turnOutputSchema),
      settings: z.record(z.string(), z.string()),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const recentTurns = await db
        .select()
        .from(schema.roomTurns)
        .orderBy(desc(schema.roomTurns.id))
        .limit(STATE_TURN_LIMIT);
      const orderedTurns = recentTurns.reverse();
      const segmentMap = await groupSegmentsByTurn(
        ctx,
        orderedTurns.map((turn: TurnRow) => turn.id),
      );
      const attachmentMap = await attachmentsOfTurns(
        ctx,
        orderedTurns.map((turn: TurnRow) => turn.id),
      );
      const settingRows = await db.select().from(schema.roomSettings);
      return {
        turns: orderedTurns.map((turn: TurnRow) => toTurn(turn, segmentMap.get(turn.id) ?? [], attachmentMap.get(turn.id))),
        settings: Object.fromEntries(settingRows.map((row: SettingRow) => [row.key, row.value])),
      };
    },
  }),

  sendMessage: defineAction({
    description: "사용자의 말을 저장하고 뮤즈 에이전트를 즉시 깨워 글과 음성으로 답하게 합니다.",
    request: z.object({
      text: z.string().trim().max(300),
      attachments: z.array(attachmentIdSchema).max(MAX_TURN_ATTACHMENTS).optional(),
      clientMessageId: z.string().trim().min(1).max(120).optional(),
      force: z.boolean().optional(),
    }),
    response: z.object({
      turn: turnOutputSchema,
      deduped: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const attachmentIds = args.attachments ?? [];
      if (!args.text && attachmentIds.length === 0) throw new Error("보낼 말이나 첨부가 없습니다.");
      await assertSendable(ctx, attachmentIds);
      if (!args.force) {
        const known = args.clientMessageId ? await readTurnOfMessage(ctx, args.clientMessageId) : undefined;
        if (known) return { turn: await deliverTurn(ctx, known, attachmentIds), deduped: true };
        const [latest] = await db.select().from(schema.roomTurns).orderBy(desc(schema.roomTurns.id)).limit(1);
        if (
          latest &&
          latest.userText === args.text &&
          latest.error === null &&
          Date.now() - latest.createdAt.getTime() < DEDUPE_WINDOW_MS &&
          latest.done === 0 &&
          (await carriesSame(ctx, latest, attachmentIds))
        ) {
          return { turn: await deliverTurn(ctx, latest, attachmentIds), deduped: true };
        }
      }
      const { turn, created } = await storeMessage(ctx, args.text, args.clientMessageId);
      return { turn: await deliverTurn(ctx, turn, attachmentIds), deduped: !created };
    },
  }),

  saveReply: defineAction({
    description: `뮤즈 에이전트가 한 턴의 답을 문장별로 저장합니다. 각 문장은 일본어 음성용 text, 한국어 표시용 display, expression(${ROOM_EXPRESSIONS.join("/")}), motion(${ROOM_MOTIONS.join("/")})을 가집니다.`,
    request: z.object({
      turnId: z.number().int().positive(),
      segments: z.array(segmentInputSchema).min(1).max(8),
      done: z.boolean().optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      savedCount: z.number().int(),
      done: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const turn = await readTurn(ctx, args.turnId);
      if (!turn) throw new Error(`대화 턴을 찾을 수 없습니다: ${args.turnId}`);

      const stored = await readSegments(ctx, args.turnId);
      const requested = args.segments.map(({ seq, text, display, expression, motion }) => ({
        seq,
        sentence: { text, display, expression: normalizeExpression(expression), motion: normalizeMotion(motion) },
      }));
      const numbered = new Set(requested.flatMap(({ seq }) => seq ?? []));
      let unclaimed = stored.filter((row) => !numbered.has(row.seq));
      let highest = stored.reduce((max, row) => Math.max(max, row.seq), 0);
      let next: number | null = null;

      for (const [index, { seq, sentence }] of requested.entries()) {
        if (seq !== undefined) {
          await db
            .insert(schema.roomTurnSegments)
            .values({ turnId: args.turnId, seq, ...sentence, createdAt: new Date() })
            .onConflictDoUpdate({
              target: [schema.roomTurnSegments.turnId, schema.roomTurnSegments.seq],
              set: sentence,
            });
          highest = Math.max(highest, seq);
          next = null;
          continue;
        }
        if (next === null) {
          const following = requested.slice(index);
          const runEnd = following.findIndex((item) => item.seq !== undefined);
          const run = (runEnd < 0 ? following : following.slice(0, runEnd)).map((item) => item.sentence);
          next = numberToContinueFrom(unclaimed, run, highest + 1);
        }
        const savedAt = await storeAtFreeNumber(ctx, args.turnId, sentence, next, numbered);
        unclaimed = unclaimed.filter((row) => row.seq !== savedAt);
        highest = Math.max(highest, savedAt);
        next = savedAt + 1;
      }

      const firstSavedAt = Math.min(...(await readSegments(ctx, args.turnId)).map((row) => row.createdAt.getTime()));
      const [saved] = await db
        .update(schema.roomTurns)
        .set({
          repliedAt: turn.repliedAt ?? new Date(firstSavedAt),
          dispatched: SENT,
          error: null,
          ...(args.done === false ? {} : { done: 1 }),
        })
        .where(eq(schema.roomTurns.id, args.turnId))
        .returning();
      if (!saved) throw new Error(`대화 턴을 찾을 수 없습니다: ${args.turnId}`);
      return { ok: true, savedCount: requested.length, done: saved.done === 1 };
    },
  }),

  getTurn: defineAction({
    description: "특정 대화 턴의 현재 상태와 저장된 문장 목록을 반환합니다.",
    request: z.object({
      turnId: z.number().int().positive(),
    }),
    response: z.object({
      turn: turnOutputSchema.nullable(),
    }),
    async handler(ctx, args) {
      const turn = await readTurn(ctx, args.turnId);
      return { turn: turn ? await showTurn(ctx, turn) : null };
    },
  }),

  readVoice: defineAction({
    description: "VM 스크립트가 shared/voice에 만든 문장별 WAV 음성을 읽어 base64로 반환합니다.",
    request: z.object({
      name: z.string().regex(/^(?:turn-\d+-\d+|rp-[a-z0-9]{1,64}-\d+-\d+)\.wav$/),
    }),
    response: z.object({
      found: z.boolean(),
      audio: z.string(),
      status: z.string().nullable(),
    }),
    privileged: [contracts.readVoice],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [kind, owner = ""] = args.name.split("-");
      let requestedAt: Date | undefined;
      if (kind === "rp") {
        const [session] = await db
          .select()
          .from(schema.roleplaySessions)
          .where(eq(schema.roleplaySessions.id, owner))
          .limit(1);
        requestedAt = session?.updatedAt;
      } else {
        const [turn] = await db
          .select()
          .from(schema.roomTurns)
          .where(eq(schema.roomTurns.id, Number(owner)))
          .limit(1);
        requestedAt = turn?.createdAt;
      }
      return ctx.executePrivileged(contracts.readVoice, {
        name: args.name,
        ...(requestedAt ? { since: requestedAt.getTime() } : {}),
      });
    },
  }),

  readPrerecordedVoice: defineAction({
    description: "공유 폴더에서 이름에 해당하는 미리 만든 WAV 음성을 읽어 base64로 반환합니다.",
    request: z.object({
      name: z.string().length(68).regex(/^[0-9a-f]{64}\.wav$/),
    }),
    response: z.object({
      found: z.boolean(),
      audio: z.string(),
    }),
    privileged: [contracts.readPrerecordedVoice],
    async handler(ctx, args) {
      return ctx.executePrivileged(contracts.readPrerecordedVoice, args);
    },
  }),

  prepareVoice: defineAction({
    description: "방을 열 때 VM의 음성 엔진(irodori-cpu)과 사용량 파일이 준비되도록 에이전트 작업을 요청합니다.",
    request: z.object({}),
    response: z.object({
      started: z.boolean(),
    }),
    privileged: [contracts.readVoiceStatus],
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const settingRows = await db.select().from(schema.roomSettings);
      const settings = new Map<string, string>(settingRows.map((row: SettingRow) => [row.key, row.value]));
      if (isVoiceOff(settings.get("voice"))) return { started: false };
      const now = Date.now();
      const [latest] = await db.select().from(schema.roomTurns).orderBy(desc(schema.roomTurns.id)).limit(1);
      if (latest && latest.dispatched === SENT && now - latest.createdAt.getTime() < WARM_AFTER_MS) return { started: false };
      const confirmedAt = Number(settings.get(VOICE_CONFIRMED_KEY) ?? Number.NaN);
      if (isVoiceUnderway(await readVoiceStatus(ctx), confirmedAt, now)) return { started: false };
      return { started: await wakeForVoice(ctx, settings.get(VOICE_WAKE_KEY), now) };
    },
  }),

  voiceReady: defineAction({
    description: "VM에서 음성 엔진 준비를 마쳤음을 알리는 에이전트 전용 액션입니다.",
    request: z.object({
      ok: z.boolean(),
      note: z.string().max(300).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
    }),
    async handler(ctx, args) {
      if (args.ok) await writeSetting(ctx, VOICE_CONFIRMED_KEY, String(Date.now()));
      return { ok: true };
    },
  }),

  getUsage: defineAction({
    description: "VM 스크립트가 shared/usage/state.json에 기록한 뮤즈 사용량 요약을 읽습니다.",
    request: z.object({
      refresh: z.boolean().optional(),
    }),
    response: usageStateSchema,
    privileged: [contracts.readUsage],
    async handler(ctx) {
      const now = Date.now();
      const raw = await ctx.executePrivileged(contracts.readUsage, {});
      return parseUsageJson(raw.found ? raw.json : null, now);
    },
  }),

  listMaids: defineAction({
    description: "VM 스크립트 register-maid.mjs가 shared/maids에 등록한 메이드 표정 그림 세트의 목록을 읽습니다.",
    request: z.object({}),
    response: z.object({
      maids: z.array(listedMaidSchema),
      broken: z.array(brokenMaidSchema),
    }),
    privileged: [contracts.listMaids],
    async handler(ctx) {
      const { entries, skipped } = await ctx.executePrivileged(contracts.listMaids, {});
      const parsed = entries.map(parseMaid);
      return {
        maids: parsed.flatMap((entry: ReturnType<typeof parseMaid>) => ("maid" in entry ? [entry.maid] : [])),
        broken: [...parsed.flatMap((entry: ReturnType<typeof parseMaid>) => ("broken" in entry ? [entry.broken] : [])), ...skipped],
      };
    },
  }),

  readMaidPicture: defineAction({
    description: "등록된 메이드의 표정 그림 한 장을 읽어 base64로 반환합니다.",
    request: z.object({
      id: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/),
      revision: z.string().regex(/^[0-9a-f]{16}$/),
      scene: z.string().regex(/^(?:normal|smile|shy|surprised|sad|angry|talk|blink)$/),
    }),
    response: z.object({
      found: z.boolean(),
      type: z.string(),
      data: z.string(),
      problem: z.string().nullable(),
    }),
    privileged: [contracts.readMaidPicture],
    async handler(ctx, args) {
      return ctx.executePrivileged(contracts.readMaidPicture, args);
    },
  }),

  readMaidClip: defineAction({
    description: "VM 스크립트 add-maid-clip.mjs가 추가한 메이드의 짧은 표정 영상 하나를 읽어 base64로 반환합니다.",
    request: z.object({
      id: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/),
      pictures: z.string().regex(/^[0-9a-f]{16}$/),
      scene: z.string().regex(/^(?:normal|smile|shy|surprised|sad|angry|talk)$/),
      revision: z.string().regex(/^[0-9a-f]{16}$/),
    }),
    response: z.object({
      found: z.boolean(),
      type: z.string(),
      data: z.string(),
      problem: z.string().nullable(),
    }),
    privileged: [contracts.readMaidClip],
    async handler(ctx, args) {
      return ctx.executePrivileged(contracts.readMaidClip, args);
    },
  }),

  setSetting: defineAction({
    description: "스페이스 전용 설정 값을 저장합니다.",
    request: z.object({
      key: z.enum(SETTING_KEYS),
      value: z.string().max(MAX_SETTING_VALUE_LENGTH),
    }),
    response: z.object({
      ok: z.boolean(),
    }),
    async handler(ctx, args) {
      const limit = SETTING_MAX_LENGTH[args.key];
      if (args.value.length > limit) {
        throw new Error(`설정 값이 허용 크기(${limit}자)를 넘었습니다: ${args.key}`);
      }
      if (args.key === "chat-seen") await moveSeenForward(ctx, args.value);
      else await writeSetting(ctx, args.key, args.value);
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
