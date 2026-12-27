export interface DrawingWord {
  word: string;
  level: "easy" | "normal" | "hard";
  accept: readonly string[];
}

export const MUSE_WORDS: readonly DrawingWord[] = [
  { word: "고양이", level: "easy", accept: ["냥이", "야옹이", "새끼 고양이", "고양이 얼굴", "캣"] },
  { word: "사과", level: "easy", accept: ["빨간 사과", "애플", "풋사과"] },
  { word: "우산", level: "easy", accept: ["비 우산", "양산", "펼친 우산"] },
  { word: "해", level: "easy", accept: ["태양", "해님", "햇님", "햇빛", "썬"] },
  { word: "눈사람", level: "easy", accept: ["스노우맨", "스노맨"] },
  { word: "열쇠", level: "normal", accept: ["키", "열쇄", "문 열쇠"] },
  { word: "선인장", level: "normal", accept: ["사막 선인장", "선인장 화분", "캑터스"] },
  { word: "주전자", level: "normal", accept: ["찻주전자", "티포트", "티팟", "포트"] },
  { word: "돛단배", level: "normal", accept: ["돛배", "요트", "범선", "배", "돗단배"] },
  { word: "등대", level: "hard", accept: ["바닷가 등대", "라이트하우스"] },
  { word: "화산", level: "hard", accept: ["화산 폭발", "불산", "분화하는 화산", "활화산"] },
  { word: "텐트", level: "hard", accept: ["천막", "캠핑", "야영", "캠핑 텐트"] },
];

const POLITE_ENDING = /(?:입니다|이에요|예요|인가요|이죠|이요|죠|요)$/;
const PARTICLES = "가|는|를|도|의|와|랑|로|님|예요|에요|네요|처럼|부터|까지";
const HANGUL = "[가-힣]";

export function normalizeAnswer(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function isSameAnswer({ word, accept }: Pick<DrawingWord, "word" | "accept">, text: string): boolean {
  const given = normalizeAnswer(text);
  const answers = [word, ...accept].map(normalizeAnswer);
  return given !== "" && (answers.includes(given) || answers.includes(given.replace(POLITE_ENDING, "")));
}

export function mentionsAnswer({ word, accept }: Pick<DrawingWord, "word" | "accept">, text: string): boolean {
  const joined = normalizeAnswer(text);
  return [word, ...accept].map(normalizeAnswer).some((answer) => {
    if (answer.length > 1) return joined.includes(answer);
    return new RegExp(`(?:^|(?!${HANGUL}).)${answer}(?=$|(?!${HANGUL}).|(?:${PARTICLES}))`, "u").test(text.normalize("NFC"));
  });
}

export const findMuseWord = (word: string): DrawingWord | undefined => MUSE_WORDS.find((entry) => entry.word === word);

export function pickMuseWords(count: number, recent: readonly string[], random: () => number): DrawingWord[] {
  const fresh = MUSE_WORDS.filter(({ word }) => !recent.includes(word));
  const pool = [...(fresh.length >= count ? fresh : MUSE_WORDS)];
  return Array.from({ length: count }, () => pool.splice(Math.floor(random() * pool.length), 1)[0]).filter((entry) => entry !== undefined);
}
