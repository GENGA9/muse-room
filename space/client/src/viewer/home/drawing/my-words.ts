// @ts-nocheck
import type { AnswerWord } from "./judge";

export type WordLevel = "easy" | "normal" | "hard";

export interface MyWord extends AnswerWord {
  level: WordLevel;
}

export const LEVEL_NAMES: Readonly<Record<WordLevel, string>> = { easy: "쉬움", normal: "보통", hard: "어려움" };

export const MY_WORDS: readonly MyWord[] = [
  { word: "집", level: "easy", accept: ["주택", "하우스", "오두막", "가정집", "작은 집", "지붕 있는 집"] },
  { word: "나무", level: "easy", accept: ["큰 나무", "나무 한 그루", "트리", "소나무"] },
  { word: "물고기", level: "easy", accept: ["생선", "금붕어", "열대어", "피쉬"] },
  { word: "안경", level: "easy", accept: ["돋보기안경", "안경테", "동그란 안경"] },
  { word: "별", level: "easy", accept: ["별 모양", "별표", "스타", "밤하늘의 별"] },
  { word: "시계", level: "easy", accept: ["벽시계", "손목시계", "알람시계", "탁상시계", "괘종시계", "자명종"] },
  { word: "로봇", level: "normal", accept: ["로보트", "장난감 로봇", "로봇 장난감", "안드로이드"] },
  { word: "자전거", level: "normal", accept: ["두발자전거", "사이클", "바이시클"] },
  { word: "기차", level: "normal", accept: ["열차", "증기기관차", "기관차", "증기 기차", "전철"] },
  { word: "달팽이", level: "normal", accept: ["집 달린 달팽이", "스네일"] },
  { word: "케이크", level: "normal", accept: ["케익", "케잌", "생일 케이크", "생일케익", "조각 케이크", "딸기 케이크"] },
  { word: "자동차", level: "normal", accept: ["차", "승용차", "자가용", "카", "트럭"] },
  { word: "폭풍우", level: "hard", accept: ["폭풍", "폭풍 속 배", "폭풍우 속 배", "폭풍우 치는 바다", "태풍", "비바람", "뇌우", "천둥 번개"] },
  { word: "달리기 경주", level: "hard", accept: ["달리기", "경주", "달리기 시합", "달리기 대회", "육상", "육상 경기", "이어달리기", "계주", "마라톤", "레이스"] },
  { word: "소풍", level: "hard", accept: ["피크닉", "나들이", "야유회", "소풍 도시락"] },
  { word: "낚시", level: "hard", accept: ["낚시하는 사람", "낚시꾼", "낚시질", "낚시하기", "물고기 잡기", "고기잡이", "바다낚시", "배낚시"] },
  { word: "생일 파티", level: "hard", accept: ["생일", "생일잔치", "생일 축하", "파티", "생일 축하 파티"] },
  { word: "놀이공원", level: "hard", accept: ["놀이동산", "테마파크", "유원지", "놀이기구"] },
];

const LEVELS: readonly WordLevel[] = ["easy", "normal", "hard"];

export function offerWords(recent: readonly string[], random: () => number): [MyWord, MyWord] {
  const pick = <Item>(items: readonly Item[]): Item => items[Math.floor(random() * items.length)]!;
  const level = pick(LEVELS);
  const all = MY_WORDS.filter((entry) => entry.level === level);
  const fresh = all.filter(({ word }) => !recent.includes(word));
  const pool = fresh.length >= 2 ? fresh : all;
  const first = pick(pool);
  return [first, pick(pool.filter((entry) => entry !== first))];
}
