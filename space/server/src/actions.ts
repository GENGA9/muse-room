import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { contracts } from "@space/privileged";
import { roleplayActions } from "./roleplay-actions";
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
const DEDUPE_WINDOW_MS = 15_000;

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
  error: z.string().nullable(),
  segments: z.array(segmentOutputSchema),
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

const maidSchema = z.object({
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
    source: z.string().nullable(),
    author: z.string().nullable(),
  }),
});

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

function toSegment(row: SegmentRow) {
  return {
    seq: row.seq,
    text: row.text,
    display: row.display,
    expression: normalizeExpression(row.expression),
    motion: normalizeMotion(row.motion),
  };
}

function toTurn(row: TurnRow, segments: readonly SegmentRow[]) {
  const ordered = [...segments].sort((a, b) => a.seq - b.seq).map(toSegment);
  return {
    id: row.id,
    userText: row.userText,
    createdAt: row.createdAt.toISOString(),
    dispatched: row.dispatched === 1,
    done: row.done === 1,
    repliedAt: row.repliedAt ? row.repliedAt.toISOString() : null,
    error: row.error,
    segments: ordered,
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
  let parsed;
  try {
    parsed = maidSchema.safeParse(JSON.parse(json ?? ""));
  } catch {
    return refuse("maid.json을 읽을 수 없습니다.");
  }
  if (!parsed.success || parsed.data.id !== id) return refuse("maid.json의 내용이 맞지 않습니다.");
  const { name, revision, width, height, face, credit } = parsed.data;
  const scenes = files.map((file) => file.slice(0, file.indexOf(".")));
  const missing = REQUIRED_MAID_SCENES.filter((scene) => !scenes.includes(scene));
  if (missing.length > 0) return refuse(`필수 그림이 빠졌습니다: ${missing.join(", ")}`);
  return { maid: { id, name, revision, width, height, face, source: credit.source, author: credit.author, scenes, ...parseMaidClips(revision, clipsJson, clipFiles) } };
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

export const Actions = {
  ...roleplayActions,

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
      const settingRows = await db.select().from(schema.roomSettings);
      return {
        turns: orderedTurns.map((turn: TurnRow) => toTurn(turn, segmentMap.get(turn.id) ?? [])),
        settings: Object.fromEntries(settingRows.map((row: SettingRow) => [row.key, row.value])),
      };
    },
  }),

  sendMessage: defineAction({
    description: "사용자의 말을 저장하고 뮤즈 에이전트를 즉시 깨워 글과 음성으로 답하게 합니다.",
    request: z.object({
      text: z.string().trim().min(1).max(300),
      clientMessageId: z.string().trim().min(1).max(120).optional(),
      force: z.boolean().optional(),
    }),
    response: z.object({
      turn: turnOutputSchema,
      deduped: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.clientMessageId && !args.force) {
        const [existing] = await db
          .select()
          .from(schema.roomTurns)
          .where(eq(schema.roomTurns.clientMessageId, args.clientMessageId))
          .limit(1);
        if (existing) {
          const segments = await db
            .select()
            .from(schema.roomTurnSegments)
            .where(eq(schema.roomTurnSegments.turnId, existing.id))
            .orderBy(asc(schema.roomTurnSegments.seq));
          return { turn: toTurn(existing, segments), deduped: true };
        }
      }

      const recent = await db
        .select()
        .from(schema.roomTurns)
        .orderBy(desc(schema.roomTurns.id))
        .limit(HISTORY_TURNS);
      const latest = recent[0];
      const nowMs = Date.now();
      if (
        !args.force &&
        latest &&
        latest.userText === args.text &&
        latest.error === null &&
        nowMs - latest.createdAt.getTime() < DEDUPE_WINDOW_MS &&
        latest.done === 0
      ) {
        const segments = await db
          .select()
          .from(schema.roomTurnSegments)
          .where(eq(schema.roomTurnSegments.turnId, latest.id))
          .orderBy(asc(schema.roomTurnSegments.seq));
        return { turn: toTurn(latest, segments), deduped: true };
      }

      const historyTurns = recent.reverse();
      const historySegments = await groupSegmentsByTurn(
        ctx,
        historyTurns.map((turn: TurnRow) => turn.id),
      );
      const [inserted] = await db
        .insert(schema.roomTurns)
        .values({
          clientMessageId: args.clientMessageId ?? null,
          userText: args.text,
          createdAt: new Date(nowMs),
          dispatched: 0,
          done: 0,
        })
        .returning();
      if (!inserted) throw new Error("말을 저장하지 못했습니다.");

      const prompt = buildReplyPrompt({
        turnId: inserted.id,
        userText: args.text,
        history: historyTurns.map((turn: TurnRow) => ({
          userText: turn.userText,
          segments: (historySegments.get(turn.id) ?? []).map((seg: SegmentRow) => ({
            seq: seg.seq,
            display: seg.display,
            text: seg.text,
          })),
        })),
      });

      let dispatched = false;
      let error: string | null = null;
      try {
        const result = await ctx.agent.spawnTask(prompt, {
          expectsAction: "saveReply",
          allowParallel: true,
          dedupeKey: `muse-room-turn-${inserted.id}`,
        });
        dispatched = result.ok;
        if (!result.ok) error = result.error ?? "뮤즈를 깨우지 못했습니다.";
      } catch (err) {
        error = errorMessage(err);
      }

      const [updated] = await db
        .update(schema.roomTurns)
        .set({ dispatched: dispatched ? 1 : 0, error })
        .where(eq(schema.roomTurns.id, inserted.id))
        .returning();

      return { turn: toTurn(updated ?? inserted, []), deduped: false };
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
      const [turn] = await db
        .select()
        .from(schema.roomTurns)
        .where(eq(schema.roomTurns.id, args.turnId))
        .limit(1);
      if (!turn) throw new Error(`대화 턴을 찾을 수 없습니다: ${args.turnId}`);

      const existing = await db
        .select()
        .from(schema.roomTurnSegments)
        .where(eq(schema.roomTurnSegments.turnId, args.turnId))
        .orderBy(asc(schema.roomTurnSegments.seq));
      let maxSeq = existing.reduce((max: number, row: SegmentRow) => Math.max(max, row.seq), 0);
      const now = new Date();
      let savedCount = 0;

      for (const raw of args.segments) {
        const text = raw.text.trim();
        const display = raw.display.trim();
        if (!text || !display) continue;
        const seq = raw.seq ?? ++maxSeq;
        if (seq > maxSeq) maxSeq = seq;
        const expression = normalizeExpression(raw.expression);
        const motion = normalizeMotion(raw.motion);
        await db
          .insert(schema.roomTurnSegments)
          .values({
            turnId: args.turnId,
            seq,
            text,
            display,
            expression,
            motion,
            createdAt: now,
          })
          .onConflictDoUpdate({
            target: [schema.roomTurnSegments.turnId, schema.roomTurnSegments.seq],
            set: { text, display, expression, motion },
          });
        savedCount++;
      }

      if (savedCount === 0) throw new Error("저장할 문장이 없습니다.");

      const markDone = turn.done === 1 || args.done !== false;
      await db
        .update(schema.roomTurns)
        .set({
          repliedAt: turn.repliedAt ?? now,
          done: markDone ? 1 : 0,
          error: null,
        })
        .where(eq(schema.roomTurns.id, args.turnId));

      return { ok: true, savedCount, done: markDone };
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
      const db = ctx.db<typeof schema>();
      const [turn] = await db
        .select()
        .from(schema.roomTurns)
        .where(eq(schema.roomTurns.id, args.turnId))
        .limit(1);
      if (!turn) return { turn: null };
      const segments = await db
        .select()
        .from(schema.roomTurnSegments)
        .where(eq(schema.roomTurnSegments.turnId, turn.id))
        .orderBy(asc(schema.roomTurnSegments.seq));
      return { turn: toTurn(turn, segments) };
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

  prepareVoice: defineAction({
    description: "방을 열 때 VM의 음성 엔진(irodori-cpu)과 사용량 파일이 준비되도록 에이전트 작업을 요청합니다.",
    request: z.object({}),
    response: z.object({
      started: z.boolean(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const settingRows = await db.select().from(schema.roomSettings);
      const settings = new Map<string, string>(settingRows.map((row: SettingRow) => [row.key, row.value]));
      if (isVoiceOff(settings.get("voice"))) return { started: false };
      const [latest] = await db.select().from(schema.roomTurns).orderBy(desc(schema.roomTurns.id)).limit(1);
      const nowMs = Date.now();
      const lastActive = Math.max(latest ? latest.createdAt.getTime() : 0, Number(settings.get("voiceWarmedAt") ?? 0));
      if (nowMs - lastActive < WARM_AFTER_MS) return { started: false };

      await db
        .insert(schema.roomSettings)
        .values({ key: "voiceWarmedAt", value: String(nowMs) })
        .onConflictDoUpdate({
          target: schema.roomSettings.key,
          set: { value: String(nowMs) },
        });

      const bucket = Math.floor(nowMs / WARM_AFTER_MS);
      const result = await ctx.agent.spawnTask(buildWarmVoicePrompt(), {
        expectsAction: "voiceReady",
        allowParallel: true,
        dedupeKey: `muse-room-warm-${bucket}`,
      });
      return { started: result.ok };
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
    async handler() {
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
      const { entries } = await ctx.executePrivileged(contracts.listMaids, {});
      const parsed = entries.map(parseMaid);
      return {
        maids: parsed.flatMap((entry: ReturnType<typeof parseMaid>) => ("maid" in entry ? [entry.maid] : [])),
        broken: parsed.flatMap((entry: ReturnType<typeof parseMaid>) => ("broken" in entry ? [entry.broken] : [])),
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
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.roomSettings)
        .values({ key: args.key, value: args.value })
        .onConflictDoUpdate({
          target: schema.roomSettings.key,
          set: { value: args.value },
        });
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
