#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const GAME_DATA_CHANGED = 5;
const FILES = { worlds: "worlds.json", sessions: "sessions.json", settings: "settings.json", cards: "cards.json", drawings: "drawings.json" };
const SESSION_FACTS = ["worldId", "worldName", "turnCount", "updatedAt"];
const DRAWING_FACTS = ["gameId", "position", "drawer", "word", "outcome", "pictureSize", "guesses", "finishedAt"];
const CARD_FACTS = ["name", "author"];
const SHIPPED_PREFIX = "shipped:";
const SETTINGS_THAT_MOVE_BY_THEMSELVES = new Set(["voiceWake", "voiceConfirmedAt", "chat-seen", "notices", "windows:desktop", "windows:mobile"]);

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

function readAnswer(folder, kind, { optional = false } = {}) {
  const file = join(folder, FILES[kind]);
  if (!existsSync(file)) {
    if (optional) return null;
    throw new Error(`적어 둔 파일이 없습니다: ${file}`);
  }
  let answer;
  try {
    answer = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(`JSON으로 읽을 수 없습니다. 잘리지 않았는지 보고 다시 적으세요: ${file}`);
  }
  if (isRecord(answer) && typeof answer.problem === "string") throw new Error(`액션이 실패한 결과입니다: ${file} (${answer.problem})`);
  return isRecord(answer) && typeof answer.json === "string" ? JSON.parse(answer.json) : answer;
}

function listOf(value, kind, facts) {
  if (!Array.isArray(value) || !value.every((item) => typeof item?.id === "string" && facts.every((fact) => item[fact] !== undefined))) {
    throw new Error(`${FILES[kind]}에는 항목마다 id${facts.map((fact) => `·${fact}`).join("")}가 있어야 합니다.`);
  }
  return new Map(value.map((item) => [item.id, item]));
}

function readDrawings(folder) {
  const answer = readAnswer(folder, "drawings");
  if (isRecord(answer) && answer.supported === false && answer.rounds === undefined) return null;
  if (!isRecord(answer) || !Array.isArray(answer.rounds)) {
    throw new Error(`${FILES.drawings}은 drawingRounds의 결과(rounds)이거나, 그 액션이 없는 옛 판이면 {"supported":false}여야 합니다.`);
  }
  return listOf(answer.rounds, "drawings", DRAWING_FACTS);
}

function readFolder(folder) {
  const settings = readAnswer(folder, "settings");
  const cards = readAnswer(folder, "cards", { optional: true });
  const values = isRecord(settings?.settings) ? settings.settings : settings;
  if (!isRecord(values)) throw new Error(`${FILES.settings}은 설정 이름과 값의 객체여야 합니다.`);
  return {
    worlds: listOf(readAnswer(folder, "worlds"), "worlds", ["name"]),
    sessions: listOf(readAnswer(folder, "sessions"), "sessions", SESSION_FACTS),
    settings: values,
    cards: cards && listOf(cards.cards ?? cards, "cards", ["name"]),
    drawings: readDrawings(folder),
  };
}

const plain = (value) => (typeof value === "object" && value !== null ? JSON.stringify(value) : (value ?? ""));
const changedFacts = (before, after, facts) => facts.filter((fact) => plain(before[fact]) !== plain(after[fact]));

export function compareGameData({ before: beforeFolder, after: afterFolder }) {
  const before = readFolder(resolve(beforeFolder));
  const after = readFolder(resolve(afterFolder));
  const report = { lostCards: [], changedCards: [], mergedCards: [], revealedCards: [], lostStories: [], changedStories: [], lostDrawings: [], changedDrawings: [], lostSettings: [], changedSettings: [], movedSettings: [] };
  const recorded = new Map([...before.worlds, ...(before.cards ?? [])]);
  for (const [id, card] of recorded) {
    const kept = after.cards?.get(id) ?? after.worlds.get(id);
    const hasTile = [...after.worlds.values()].some((tile) => changedFacts(card, tile, CARD_FACTS).length === 0);
    const shippedTwin = after.worlds.get(`${SHIPPED_PREFIX}${id}`);
    if (kept) {
      const isChanged = changedFacts(card, kept, CARD_FACTS).length > 0;
      const wasHiddenBehindThis = isChanged && shippedTwin && changedFacts(card, shippedTwin, CARD_FACTS).length === 0;
      if (wasHiddenBehindThis) report.revealedCards.push(`${id} ${kept.name}`);
      else if (isChanged) report.changedCards.push(`${id} ${card.name}`);
      else if (!after.worlds.has(id)) (hasTile ? report.mergedCards : report.lostCards).push(`${id} ${card.name}`);
    } else if (id.startsWith("custom-") || before.cards?.has(id) || !hasTile) {
      report.lostCards.push(`${id} ${card.name}`);
    }
  }
  for (const [id, story] of before.sessions) {
    const kept = after.sessions.get(id);
    if (!kept) report.lostStories.push(`${id} ${story.worldName}`);
    else if (changedFacts(story, kept, SESSION_FACTS).length) report.changedStories.push(`${id} ${story.worldName}: ${changedFacts(story, kept, SESSION_FACTS).join(", ")}`);
  }
  const drawings = before.drawings ?? new Map();
  for (const [id, round] of after.drawings ? drawings : []) {
    const kept = after.drawings.get(id);
    if (!kept) report.lostDrawings.push(`${id} ${round.word}`);
    else if (changedFacts(round, kept, DRAWING_FACTS).length) report.changedDrawings.push(`${id} ${round.word}: ${changedFacts(round, kept, DRAWING_FACTS).join(", ")}`);
  }
  for (const [key, value] of Object.entries(before.settings)) {
    if (after.settings[key] === undefined) report.lostSettings.push(key);
    else if (after.settings[key] !== value) (SETTINGS_THAT_MOVE_BY_THEMSELVES.has(key) ? report.movedSettings : report.changedSettings).push(key);
  }
  const stops = [report.lostCards, report.changedCards, report.lostStories, report.changedStories, report.lostDrawings, report.changedDrawings, report.lostSettings, report.changedSettings];
  const added = (from, to) => [...to.keys()].filter((id) => !from.has(id));
  return {
    same: stops.every((found) => found.length === 0),
    counts: { cards: [recorded.size, new Map([...after.worlds, ...(after.cards ?? [])]).size], stories: [before.sessions.size, after.sessions.size], drawings: [before.drawings?.size ?? null, after.drawings?.size ?? null] },
    unverifiedDrawings: after.drawings ? 0 : drawings.size,
    ...report,
    newCards: added(recorded, after.worlds),
    newStories: added(before.sessions, after.sessions),
  };
}

function main() {
  const text = { type: "string" };
  const { values: options } = parseArgs({ options: { before: text, after: text } });
  if (!options.before || !options.after) throw new Error("--before <먼저 적은 폴더>와 --after <나중에 적은 폴더>를 지정하세요.");
  const report = compareGameData(options);
  console.log(JSON.stringify(report, null, 2));
  if (report.same) return;
  console.error("사용자 카드·이야기·그림·설정이 줄었거나 달라졌습니다. 다음 단계로 가지 말고 멈춘 뒤 이 목록을 사용자에게 알리세요. 아무것도 지우거나 고치지 마세요.");
  process.exitCode = GAME_DATA_CHANGED;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
