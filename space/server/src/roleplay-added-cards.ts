import { contracts } from "@space/privileged";
import { defineAction, z, type Ctx } from "@hatch/space-sdk";
import { latestWorlds, worldFromRow } from "./roleplay-actions";
import { cardVersion, importWorld, summarizeWorld, type RoleplayWorld } from "./roleplay-core";
import * as schema from "./schema";

const savedCard = z.object({ id: z.string(), name: z.string(), author: z.string(), addedAt: z.number() });

function bytesOf(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function isSameCard(left: RoleplayWorld, right: RoleplayWorld): boolean {
  const [content, pictures] = cardVersion(left);
  const [otherContent, otherPictures] = cardVersion(right);
  return content === otherContent && pictures === otherPictures;
}

function writtenId(json: string): string {
  const card = JSON.parse(json) as { worldDefinition?: { id?: unknown }; id?: unknown };
  const id = card.worldDefinition?.id ?? card.id;
  return typeof id === "string" ? id : "";
}

async function rowsOfCards(ctx: Ctx) {
  return ctx.db<typeof schema>().select().from(schema.roleplayWorlds);
}

function matchesRow(row: { json: string }, world: RoleplayWorld): boolean {
  try {
    return isSameCard(worldFromRow(row), world);
  } catch {
    return false;
  }
}

export const addedCardActions = {
  roleplayAddCard: defineAction({
    description:
      "뮤즈 에이전트 전용: VM 스크립트 add-card.mjs가 shared/roleplay-cards에 놓은 시나리오 카드 하나를 사용자 카드로 DB에 저장합니다. 같은 카드가 이미 있으면 다시 넣지 않습니다.",
    request: z.object({ card: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/) }),
    response: z.object({
      status: z.enum(["added", "already", "failed"]),
      id: z.string().nullable(),
      name: z.string().nullable(),
      problem: z.string().nullable(),
    }),
    privileged: [contracts.readRoleplayCard],
    async handler(ctx, args) {
      try {
        const { json, problem } = await ctx.executePrivileged(contracts.readRoleplayCard, { card: args.card });
        if (json === null) return { status: "failed" as const, id: null, name: null, problem: problem ?? "missing" };
        const written = writtenId(json);
        const rows = await rowsOfCards(ctx);
        const taken = new Set([...rows.map((row) => row.id), ...latestWorlds().map((world) => world.definition.id)]);
        const world = importWorld(
          { fileName: `${args.card}.json`, base64: bytesOf(json) },
          written && !taken.has(written) ? written : `custom-${globalThis.crypto.randomUUID().replace(/-/g, "")}`,
        );
        const { name } = world.definition;
        const saved = rows.find((row) => matchesRow(row, world));
        if (saved) return { status: "already" as const, id: saved.id, name, problem: null };
        const { id } = world.definition;
        await ctx
          .db<typeof schema>()
          .insert(schema.roleplayWorlds)
          .values({ id, json: JSON.stringify(world), summary: JSON.stringify(summarizeWorld(world)), createdAt: new Date() });
        return { status: "added" as const, id, name, problem: null };
      } catch (error) {
        return { status: "failed" as const, id: null, name: null, problem: error instanceof Error ? error.message : String(error) };
      }
    },
  }),

  roleplaySavedCards: defineAction({
    description: "뮤즈 에이전트 전용: 사용자가 추가해 DB에 있는 시나리오 카드의 id·이름·작가·추가 시각을 읽기만 합니다. 화면 목록에서 기본 카드와 하나로 합쳐 보이는 카드도 나옵니다.",
    request: z.object({}),
    response: z.object({ cards: z.array(savedCard) }),
    async handler(ctx) {
      const rows = await rowsOfCards(ctx);
      return {
        cards: rows.map((row) => {
          const { name, author } = JSON.parse(row.summary) as { name: string; author?: string };
          return { id: row.id, name, author: author ?? "", addedAt: row.createdAt.getTime() };
        }),
      };
    },
  }),

  roleplayListPictures: defineAction({
    description: "롤플레잉 화면: 사용자 카드에 딸린 그림(shared/roleplay-art)의 이름 목록을 읽습니다.",
    request: z.object({}),
    response: z.object({ backgrounds: z.array(z.string()), portraits: z.array(z.string()) }),
    privileged: [contracts.listRoleplayPictures],
    async handler(ctx) {
      return ctx.executePrivileged(contracts.listRoleplayPictures, {});
    },
  }),

  roleplayReadPicture: defineAction({
    description: "롤플레잉 화면: 사용자 카드에 딸린 그림 한 장을 읽어 base64로 반환합니다.",
    request: z.object({
      kind: z.enum(["backgrounds", "portraits"]),
      id: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/),
    }),
    response: z.object({ found: z.boolean(), type: z.string(), data: z.string(), problem: z.string().nullable() }),
    privileged: [contracts.readRoleplayPicture],
    async handler(ctx, args) {
      return ctx.executePrivileged(contracts.readRoleplayPicture, args);
    },
  }),
};
