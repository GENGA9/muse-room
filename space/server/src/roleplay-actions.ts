import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { and, desc, eq } from "drizzle-orm";
import { buildRoleplaySubmitInstruction } from "./prompt";
import {
  applyActorReply,
  beginTurn,
  buildActorPrompt,
  CARD_HISTORY,
  commitSession,
  coverArtOf,
  failTurn,
  fogHarbor,
  hasOwnPictures,
  importWorld,
  lastTurn,
  loadSession,
  matchShipped,
  namesakeOf,
  preferredStartWorld,
  visibleWorldSummaries,
  worldsFromCardPack,
  parseActorReply,
  rainyManor,
  retryTurn,
  rewindSession,
  serializeSession,
  shippedStartId,
  startSession,
  summarizeSession,
  summarizeWorld,
  validateWorld,
  viewSessionWithLatestArt,
  type ImportedCard,
  type RoleplaySession,
  type RoleplayWorld,
  type SessionStore,
  type SessionSummary,
  type SessionView,
  type WorldSummary,
} from "./roleplay-core";
import { ROLEPLAY_CARD_PACK } from "./roleplay-card-pack";
import * as schema from "./schema";

export const ROLEPLAY_REPLY_TIMEOUT_MS = 60_000;

const MAX_SEGMENTS = 8;
const MAX_TEXT = 4000;
const MAX_VOICE_TEXT = 300;
const MAX_DIRECTIVES = 32;
const MAX_CHOICES = 4;
const BUILTIN_WORLDS: readonly RoleplayWorld[] = [rainyManor, fogHarbor];
const STORY_CHANGED = "그 사이에 이야기가 바뀌었어요. 다시 열어 확인해 주세요.";

function bundledWorlds(): readonly RoleplayWorld[] {
  return worldsFromCardPack(ROLEPLAY_CARD_PACK);
}

export function latestWorlds(): readonly RoleplayWorld[] {
  return [...BUILTIN_WORLDS, ...bundledWorlds()];
}

function savedSummaryParts(json: string): Pick<WorldSummary, "author" | "coverArt"> {
  try {
    const saved = JSON.parse(json) as Partial<RoleplayWorld>;
    const author = typeof saved.definition?.author === "string" ? saved.definition.author.trim() : "";
    const coverArt = coverArtOf(saved.presentation);
    return { ...(author ? { author } : {}), ...(coverArt ? { coverArt } : {}) };
  } catch {
    return {};
  }
}

function summaryFromRow(row: WorldRow): WorldSummary {
  const summary = JSON.parse(row.summary) as WorldSummary;
  const author = summary.author?.trim();
  if (author && summary.coverArt) return summary;
  const saved = savedSummaryParts(row.json);
  return { ...saved, ...summary, ...(!author && saved.author ? { author: saved.author } : {}) };
}

export function worldFromRow(row: Pick<WorldRow, "json">): RoleplayWorld {
  const saved = JSON.parse(row.json) as RoleplayWorld;
  return validateWorld(saved.definition, saved);
}

function importedCard(row: WorldRow, shipped: readonly RoleplayWorld[]): ImportedCard {
  const summary = summaryFromRow(row);
  if (!namesakeOf({ ...summary, id: row.id }, shipped)) return { summary, world: null };
  try {
    return { summary, world: worldFromRow(row) };
  } catch {
    return { summary, world: null };
  }
}

type SessionRow = typeof schema.roleplaySessions.$inferSelect;
type SessionListRow = Omit<SessionSummary, "updatedAt"> & { updatedAt: Date };
type WorldRow = typeof schema.roleplayWorlds.$inferSelect;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function randomId(prefix: string): string {
  return `${prefix}${globalThis.crypto.randomUUID().replace(/-/g, "")}`;
}

const screenResponse = z.object({
  problem: z.string().nullable(),
  json: z.string().nullable(),
});

async function answerScreen(work: () => Promise<unknown>): Promise<{ problem: string | null; json: string | null }> {
  try {
    return { problem: null, json: JSON.stringify((await work()) ?? null) };
  } catch (error) {
    return { problem: errorMessage(error), json: null };
  }
}

function sessionColumns(session: RoleplaySession) {
  const summary = summarizeSession(session);
  return {
    revision: session.revision,
    worldId: summary.worldId,
    worldName: summary.worldName,
    title: summary.title,
    turnCount: summary.turnCount,
    lastLine: summary.lastLine,
    updatedAt: new Date(summary.updatedAt),
  };
}

function sessionStore(ctx: Ctx): SessionStore {
  const db = ctx.db<typeof schema>();
  return {
    async read(sessionId) {
      const [row] = await db
        .select()
        .from(schema.roleplaySessions)
        .where(eq(schema.roleplaySessions.id, sessionId))
        .limit(1);
      return row ? (row as SessionRow).json : null;
    },
    async compareAndSwap({ sessionId, expectedRevision, json }) {
      const changed = await db
        .update(schema.roleplaySessions)
        .set({ json, ...sessionColumns(JSON.parse(json) as RoleplaySession) })
        .where(and(eq(schema.roleplaySessions.id, sessionId), eq(schema.roleplaySessions.revision, expectedRevision)))
        .returning({ id: schema.roleplaySessions.id });
      return changed.length === 1;
    },
  };
}

function screenView(session: RoleplaySession, now = Date.now()): SessionView {
  const view = viewSessionWithLatestArt(session, latestWorlds(), CARD_HISTORY);
  return {
    ...view,
    overdue: view.state === "waiting" && now - session.updatedAt >= ROLEPLAY_REPLY_TIMEOUT_MS,
    turns: view.turns.map((turn) =>
      turn.voiceKey ? turn : { ...turn, segments: turn.segments.map((segment) => ({ ...segment, hasVoice: false })) },
    ),
  };
}

async function sessionWorldIds(ctx: Ctx): Promise<Set<string>> {
  const db = ctx.db<typeof schema>();
  const rows: { worldId: string }[] = await db
    .select({ worldId: schema.roleplaySessions.worldId })
    .from(schema.roleplaySessions);
  return new Set(rows.map((row) => row.worldId));
}

async function savedWorld(ctx: Ctx, worldId: string): Promise<RoleplayWorld | null> {
  const db = ctx.db<typeof schema>();
  const [row] = await db.select().from(schema.roleplayWorlds).where(eq(schema.roleplayWorlds.id, worldId)).limit(1);
  if (!row) return null;
  return worldFromRow(row as WorldRow);
}

async function findWorld(ctx: Ctx, worldId: string): Promise<RoleplayWorld> {
  const shippedId = shippedStartId(worldId);
  const wanted = (world: RoleplayWorld) => world.definition.id === (shippedId ?? worldId);
  const builtin = BUILTIN_WORLDS.find(wanted) ?? null;
  const bundled = builtin ? null : (bundledWorlds().find(wanted) ?? null);
  const shipped = builtin ?? bundled;
  const saved = shippedId === null ? await savedWorld(ctx, worldId) : null;
  if (saved && shipped) {
    const match = matchShipped(saved, [shipped], CARD_HISTORY);
    if (!match?.sameContent || hasOwnPictures(match, saved)) return saved;
  }
  const hasSession = Boolean(bundled && saved) && (await sessionWorldIds(ctx)).has(worldId);
  const chosen = preferredStartWorld({ builtin, bundled, saved, hasSession });
  if (!chosen) throw new Error("선택한 세계를 찾지 못했어요.");
  return chosen;
}

async function commitOrExplain(store: SessionStore, current: RoleplaySession, next: RoleplaySession): Promise<void> {
  if (!(await commitSession(store, current, next))) throw new Error(STORY_CHANGED);
}

async function askMuse(ctx: Ctx, store: SessionStore, pending: RoleplaySession): Promise<RoleplaySession> {
  let problem: string | null = null;
  try {
    const prompt = buildActorPrompt(pending, {
      latestWorlds: latestWorlds(),
      cardHistory: CARD_HISTORY,
      submitInstruction: buildRoleplaySubmitInstruction({
        sessionId: pending.id,
        revision: pending.revision,
        voiceKey: `${pending.id}-${pending.revision}`,
      }),
    });
    const result = await ctx.agent.spawnTask(prompt, {
      expectsAction: "roleplaySubmit",
      allowParallel: true,
      dedupeKey: `muse-room-roleplay-${pending.id}-${pending.revision}`,
    });
    if (!result.ok) problem = result.error ?? "뮤즈를 깨우지 못했습니다.";
  } catch (error) {
    problem = errorMessage(error);
  }
  if (problem === null) return pending;
  const failed = failTurn(pending, pending.revision, problem, Date.now());
  return (await commitSession(store, pending, failed)) ? failed : loadSession(store, pending.id);
}

const submittedSegment = z.object({
  kind: z.string().nullable().optional(),
  speaker: z.string().nullable().optional(),
  display: z.string().nullable().optional(),
  voice: z.string().nullable().optional(),
  expression: z.string().nullable().optional(),
  motion: z.string().nullable().optional(),
});

interface SubmittedSegment {
  kind?: string | null | undefined;
  speaker?: string | null | undefined;
  display?: string | null | undefined;
  voice?: string | null | undefined;
  expression?: string | null | undefined;
  motion?: string | null | undefined;
}

interface SubmittedReply {
  segments?: SubmittedSegment[] | null | undefined;
  directives?: string[] | null | undefined;
  choices?: string[] | null | undefined;
  summary?: string | null | undefined;
  location?: string | null | undefined;
}

function filled(value: string | null | undefined): string | null {
  return value && value.trim() ? value : null;
}

function completeReply(submitted: SubmittedReply) {
  return {
    segments: (submitted.segments ?? []).map((segment) => ({
      kind: segment.kind ?? "",
      speaker: filled(segment.speaker),
      display: segment.display ?? "",
      voice: segment.kind === "speech" ? filled(segment.voice) : null,
      expression: filled(segment.expression) ?? "normal",
      motion: filled(segment.motion),
    })),
    directives: submitted.directives ?? [],
    choices: submitted.choices ?? [],
    summary: filled(submitted.summary),
    location: filled(submitted.location),
  };
}

function lineProblems(name: string, lines: readonly string[], maxCount: number, maxLength: number): string[] {
  const problems: string[] = [];
  if (lines.length > maxCount) problems.push(`${name}는 ${maxCount}개까지입니다.`);
  lines.forEach((line, index) => {
    if (!line.trim() || line.length > maxLength) problems.push(`${name}[${index}]는 1~${maxLength}자 문자열이어야 합니다.`);
  });
  return problems;
}

function replyProblems(reply: ReturnType<typeof completeReply>): string[] {
  const problems: string[] = [];
  if (reply.segments.length < 1 || reply.segments.length > MAX_SEGMENTS) {
    problems.push(`segments는 1~${MAX_SEGMENTS}개의 배열이어야 합니다.`);
  }
  reply.segments.forEach((segment, index) => {
    const at = `segments[${index}]`;
    if (segment.kind !== "narration" && segment.kind !== "speech") problems.push(`${at}.kind는 "narration" 또는 "speech"여야 합니다.`);
    if (!segment.display.trim() || segment.display.length > MAX_TEXT) problems.push(`${at}.display는 1~${MAX_TEXT}자여야 합니다.`);
    if (segment.kind === "speech" && (segment.speaker === null || segment.speaker.length > 120)) {
      problems.push(`${at}.speaker에는 대사를 하는 인물 이름(120자 이하)이 필요합니다.`);
    }
    if (segment.voice !== null && segment.voice.length > MAX_VOICE_TEXT) {
      problems.push(`${at}.voice는 ${MAX_VOICE_TEXT}자 이하여야 합니다.`);
    }
    if (segment.expression.length > 40 || (segment.motion?.length ?? 0) > 40) {
      problems.push(`${at}.expression과 motion은 목록의 이름 하나여야 합니다.`);
    }
  });
  problems.push(...lineProblems("directives", reply.directives, MAX_DIRECTIVES, 2000));
  problems.push(...lineProblems("choices", reply.choices, MAX_CHOICES, 240));
  if ((reply.summary?.length ?? 0) > MAX_TEXT) problems.push(`summary는 ${MAX_TEXT}자 이하여야 합니다.`);
  return problems;
}

function speakInputFor(segments: readonly { voice: string | null }[]): string | null {
  const voiced = segments.flatMap((segment, index) =>
    segment.voice === null ? [] : [{ seq: index + 1, text: segment.voice.replace(/\s+/g, " ").trim() }],
  );
  return voiced.length ? JSON.stringify({ segments: voiced }) : null;
}

function submitResult(
  status: "applied" | "stale" | "invalid" | "missing",
  extra: { problems?: string[]; speakInput?: string | null; rejected?: string[] } = {},
) {
  return { status, problems: extra.problems ?? [], speakInput: extra.speakInput ?? null, rejected: extra.rejected ?? [] };
}

export const roleplayActions = {
  roleplayListWorlds: defineAction({
    description: "롤플레잉 화면: 고를 수 있는 세계 목록을 반환합니다.",
    request: z.object({}),
    response: screenResponse,
    async handler(ctx) {
      return answerScreen(async (): Promise<WorldSummary[]> => {
        const db = ctx.db<typeof schema>();
        const rows: WorldRow[] = await db.select().from(schema.roleplayWorlds).orderBy(desc(schema.roleplayWorlds.createdAt));
        const shipped = latestWorlds();
        return visibleWorldSummaries({
          imported: rows.map((row) => importedCard(row, shipped)),
          sessionWorldIds: await sessionWorldIds(ctx),
          bundled: bundledWorlds(),
          builtin: BUILTIN_WORLDS,
          history: CARD_HISTORY,
        });
      });
    },
  }),

  roleplayListSessions: defineAction({
    description: "롤플레잉 화면: 저장된 이야기 목록을 최근 순서로 반환합니다.",
    request: z.object({}),
    response: screenResponse,
    async handler(ctx) {
      return answerScreen(async (): Promise<SessionSummary[]> => {
        const db = ctx.db<typeof schema>();
        const table = schema.roleplaySessions;
        const rows: SessionListRow[] = await db
          .select({
            id: table.id,
            worldId: table.worldId,
            worldName: table.worldName,
            title: table.title,
            turnCount: table.turnCount,
            lastLine: table.lastLine,
            updatedAt: table.updatedAt,
          })
          .from(table)
          .orderBy(desc(table.updatedAt));
        return rows.map((row) => ({ ...row, updatedAt: row.updatedAt.getTime() }));
      });
    },
  }),

  roleplayStart: defineAction({
    description: "롤플레잉 화면: 세계의 시작 장면으로 새 이야기를 만듭니다. 뮤즈를 깨우지 않습니다.",
    request: z.object({
      worldId: z.string().min(1).max(120),
      greetingId: z.string().min(1).max(120).optional(),
      playerName: z.string().max(120).optional(),
    }),
    response: screenResponse,
    async handler(ctx, args) {
      return answerScreen(async () => {
        const session = startSession(await findWorld(ctx, args.worldId), {
          id: randomId("s"),
          now: Date.now(),
          random: Math.random,
          ...(args.greetingId ? { greetingId: args.greetingId } : {}),
          ...(args.playerName ? { playerName: args.playerName } : {}),
        });
        const db = ctx.db<typeof schema>();
        await db
          .insert(schema.roleplaySessions)
          .values({ id: session.id, json: serializeSession(session), ...sessionColumns(session) });
        return screenView(session);
      });
    },
  }),

  roleplayOpen: defineAction({
    description: "롤플레잉 화면: 저장된 이야기 하나를 읽습니다.",
    request: z.object({ sessionId: z.string().min(1).max(64) }),
    response: screenResponse,
    async handler(ctx, args) {
      return answerScreen(async () => screenView(await loadSession(sessionStore(ctx), args.sessionId)));
    },
  }),

  roleplayAct: defineAction({
    description: "롤플레잉 화면: 플레이어의 행동을 저장하고 뮤즈 에이전트를 깨웁니다.",
    request: z.object({
      sessionId: z.string().min(1).max(64),
      text: z.string().trim().min(1).max(MAX_TEXT),
      clientMessageId: z.string().trim().min(1).max(160),
    }),
    response: screenResponse,
    async handler(ctx, args) {
      return answerScreen(async () => {
        const store = sessionStore(ctx);
        const session = await loadSession(store, args.sessionId);
        if (session.seen.includes(args.clientMessageId)) return screenView(session);
        const ready = session.problem === null ? session : { ...session, pending: null, problem: null };
        const next = beginTurn(ready, { text: args.text, clientMessageId: args.clientMessageId, now: Date.now() });
        if (!(await commitSession(store, session, next))) {
          const latest = await loadSession(store, args.sessionId);
          if (latest.seen.includes(args.clientMessageId)) return screenView(latest);
          throw new Error(STORY_CHANGED);
        }
        return screenView(await askMuse(ctx, store, next));
      });
    },
  }),

  roleplayRetry: defineAction({
    description: "롤플레잉 화면: 답이 없거나 실패한 행동을 다시 보내거나, 마지막 턴을 다시 쓰게 합니다.",
    request: z.object({ sessionId: z.string().min(1).max(64) }),
    response: screenResponse,
    async handler(ctx, args) {
      return answerScreen(async () => {
        const store = sessionStore(ctx);
        const session = await loadSession(store, args.sessionId);
        const next = retryTurn(session, Date.now());
        await commitOrExplain(store, session, next);
        return screenView(await askMuse(ctx, store, next));
      });
    },
  }),

  roleplayRewind: defineAction({
    description: "롤플레잉 화면: 지정한 턴까지 되돌립니다.",
    request: z.object({ sessionId: z.string().min(1).max(64), turnId: z.number().int().min(0) }),
    response: screenResponse,
    async handler(ctx, args) {
      return answerScreen(async () => {
        const store = sessionStore(ctx);
        const session = await loadSession(store, args.sessionId);
        const next = rewindSession(session, args.turnId, Date.now());
        await commitOrExplain(store, session, next);
        return screenView(next);
      });
    },
  }),

  roleplayRemove: defineAction({
    description: "롤플레잉 화면: 저장된 이야기를 지웁니다.",
    request: z.object({ sessionId: z.string().min(1).max(64) }),
    response: screenResponse,
    async handler(ctx, args) {
      return answerScreen(async () => {
        const db = ctx.db<typeof schema>();
        await db.delete(schema.roleplaySessions).where(eq(schema.roleplaySessions.id, args.sessionId));
        return null;
      });
    },
  }),

  roleplayImportWorld: defineAction({
    description: "롤플레잉 화면: 사용자가 고른 세계 파일이나 캐릭터 카드를 가져옵니다.",
    request: z.object({
      fileName: z.string().min(1).max(260),
      base64: z.string().min(1).max(900_000),
      cover: z.string().max(280_000).optional(),
      packed: z.enum(["gzip"]).optional(),
    }),
    response: screenResponse,
    async handler(ctx, args) {
      return answerScreen(async () => {
        const world = importWorld(
          {
            fileName: args.fileName,
            base64: args.base64,
            ...(args.cover ? { cover: args.cover } : {}),
            ...(args.packed ? { packed: "gzip" as const } : {}),
          },
          randomId("custom-"),
        );
        const summary = summarizeWorld(world);
        const db = ctx.db<typeof schema>();
        await db.insert(schema.roleplayWorlds).values({
          id: world.definition.id,
          json: JSON.stringify(world),
          summary: JSON.stringify(summary),
          createdAt: new Date(),
        });
        return summary;
      });
    },
  }),

  roleplaySubmit: defineAction({
    description:
      "뮤즈 에이전트 전용: 롤플레잉의 한 턴 답을 저장합니다. segments는 kind(narration/speech), speaker, display(한국어), voice(일본어 대사 또는 null), expression, motion을 가집니다. status가 invalid이면 저장하지 않았으니 problems를 고쳐 다시 부릅니다. narrateDeadSpeakers로 사망자 대사를 무음의 회상으로 바꿀 수 있습니다.",
    request: z.object({
      sessionId: z.string().min(1).max(64),
      revision: z.number().int().min(0),
      segments: z.array(submittedSegment).nullable().optional(),
      directives: z.array(z.string()).nullable().optional(),
      choices: z.array(z.string()).nullable().optional(),
      summary: z.string().nullable().optional(),
      location: z.string().nullable().optional(),
      narrateDeadSpeakers: z.boolean().optional(),
    }),
    response: z.object({
      status: z.enum(["applied", "stale", "invalid", "missing"]),
      problems: z.array(z.string()),
      speakInput: z.string().nullable(),
      rejected: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const store = sessionStore(ctx);
      if ((await store.read(args.sessionId)) === null) return submitResult("missing");
      const session = await loadSession(store, args.sessionId);
      if (!session.pending || args.revision !== session.revision || session.problem !== null) return submitResult("stale");
      const reply = completeReply(args);
      const problems = replyProblems(reply);
      if (problems.length) return submitResult("invalid", { problems });
      try {
        parseActorReply(reply);
      } catch (error) {
        return submitResult("invalid", { problems: [errorMessage(error)] });
      }
      const result = applyActorReply(session, {
        revision: args.revision, reply, now: Date.now(), random: Math.random, narrateDeadSpeakers: args.narrateDeadSpeakers,
      });
      if (result.status === "invalid") {
        return submitResult("invalid", { problems: result.problems ?? [result.session.problem ?? "답을 처리하지 못했습니다."] });
      }
      if (result.status !== "applied" || !(await commitSession(store, session, result.session))) return submitResult("stale");
      const savedSegments = lastTurn(result.session).segments;
      return submitResult("applied", {
        speakInput: speakInputFor(reply.segments.map((segment, index) =>
          savedSegments[index]?.kind === "speech" ? segment : { voice: null })),
        rejected: result.rejected.map((item) => `${item.text} (${item.reason})`),
      });
    },
  }),
};
