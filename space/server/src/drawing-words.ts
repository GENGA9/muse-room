export const WORD_KINDS = ["thing", "scene", "tale"] as const;
export type WordKind = (typeof WORD_KINDS)[number];

export const WORD_HINTS = ["thing", "action", "scene", "proverb", "fairytale"] as const;
export type WordHint = (typeof WORD_HINTS)[number];

export const HINT_STEPS = ["blanks", "letter"] as const;
export type HintStep = (typeof HINT_STEPS)[number];

export interface DrawingWord {
  word: string;
  kind: WordKind;
  hint: WordHint;
  level: "easy" | "normal" | "hard";
  clue: string;
  accept: readonly string[];
  keys?: readonly (readonly string[])[];
}

type AnswerWord = Pick<DrawingWord, "word" | "accept" | "keys">;

export const MUSE_WORDS: readonly DrawingWord[] = [
  { word: "넥타이 맨 뱀", kind: "thing", hint: "thing", level: "easy", clue: "맨", accept: ["넥타이 한 뱀"], keys: [["뱀", "지렁이"], ["넥타이"]] },
  { word: "로켓 탄 토끼", kind: "thing", hint: "thing", level: "normal", clue: "탄", accept: ["로켓 타는 토끼"], keys: [["토끼"], ["로켓", "로케트", "우주선"]] },
  { word: "왕관 쓴 버섯", kind: "thing", hint: "thing", level: "easy", clue: "쓴", accept: ["왕관 쓴 송이버섯"], keys: [["버섯"], ["왕관", "금관", "크라운", "티아라"]] },
  { word: "우는 양파", kind: "thing", hint: "thing", level: "easy", clue: "우", accept: ["눈물 흘리는 양파"], keys: [["양파"], ["우는", "울고", "운다", "울어", "울보", "눈물", "슬픈", "슬퍼", "울었"]] },
  { word: "달리기하는 선인장", kind: "thing", hint: "thing", level: "normal", clue: "기", accept: ["달리는 선인장"], keys: [["선인장"], ["달리기", "달리는", "달려", "달린다", "뛰는", "뛰어", "뛰고", "뛴다", "조깅", "마라톤", "러닝", "달렸", "뛰었"]] },
  { word: "스케이트보드 타는 거북이", kind: "thing", hint: "thing", level: "normal", clue: "타", accept: ["보드 타는 거북이"], keys: [["거북이", "거북"], ["스케이트보드", "스케보", "보드타", "보드를타", "보드탄"]] },
  { word: "줄넘기하는 달걀", kind: "thing", hint: "thing", level: "normal", clue: "기", accept: ["줄넘기하는 계란"], keys: [["달걀", "계란"], ["줄넘", "줄을넘", "줄뛰"]] },
  { word: "낚시하는 고양이", kind: "thing", hint: "thing", level: "normal", clue: "시", accept: ["고양이 낚시꾼"], keys: [["고양이", "냥이", "야옹이"], ["낚시", "낚싯", "낚는", "고기잡", "고기를잡"]] },
  { word: "역기 드는 개미", kind: "thing", hint: "thing", level: "normal", clue: "드", accept: ["역도하는 개미"], keys: [["개미"], ["역기", "역도", "바벨", "아령", "덤벨", "헬스", "웨이트"]] },
  { word: "그네 타는 코끼리", kind: "thing", hint: "thing", level: "normal", clue: "타", accept: ["코끼리 그네 타기"], keys: [["코끼리"], ["그네"]] },
  { word: "자전거 타는 문어", kind: "thing", hint: "thing", level: "hard", clue: "타", accept: ["자전거 탄 문어"], keys: [["문어", "낙지", "쭈꾸미", "주꾸미"], ["자전거", "사이클"]] },
  { word: "훌라후프 돌리는 기린", kind: "thing", hint: "thing", level: "normal", clue: "돌", accept: ["훌라후프 하는 기린"], keys: [["기린"], ["훌라", "후프"]] },
  { word: "목욕하는 로봇", kind: "thing", hint: "thing", level: "normal", clue: "욕", accept: ["욕조에 들어간 로봇"], keys: [["로봇", "로보트"], ["목욕", "욕조", "반신욕", "샤워", "씻는", "씻고", "씻었"]] },
  { word: "기타 치는 당근", kind: "thing", hint: "thing", level: "normal", clue: "치", accept: ["기타 연주하는 당근"], keys: [["당근", "홍당무"], ["기타"]] },
  { word: "낙하산 탄 돼지", kind: "thing", hint: "thing", level: "normal", clue: "탄", accept: ["낙하산 타는 돼지"], keys: [["돼지"], ["낙하산", "스카이다이빙"]] },
  { word: "이 닦는 악어", kind: "thing", hint: "thing", level: "normal", clue: "닦", accept: ["양치하는 악어"], keys: [["악어"], ["양치", "이닦", "이를닦", "이빨닦", "이빨을닦", "칫솔", "치카"]] },
  { word: "스키 타는 눈사람", kind: "thing", hint: "thing", level: "normal", clue: "타", accept: ["눈사람 스키 타기"], keys: [["눈사람", "스노우맨", "스노맨"], ["스키"]] },
  { word: "아이스크림 먹는 펭귄", kind: "thing", hint: "thing", level: "normal", clue: "먹", accept: ["아이스크림 든 펭귄"], keys: [["펭귄", "팽귄", "펭긴"], ["아이스크림", "아이스콘", "소프트콘"]] },
  { word: "책 읽는 상어", kind: "thing", hint: "thing", level: "normal", clue: "읽", accept: ["독서하는 상어"], keys: [["상어"], ["책", "책읽", "책보", "독서"]] },
  { word: "망토 두른 식빵", kind: "thing", hint: "thing", level: "normal", clue: "두", accept: ["망토 입은 식빵"], keys: [["식빵", "토스트", "빵"], ["망토", "망또", "영웅", "히어로"]] },

  { word: "바나나 껍질 밟고 넘어지기", kind: "scene", hint: "scene", level: "normal", clue: "넘", accept: ["바나나 껍질에 미끄러지기"], keys: [["바나나"], ["넘어", "미끄러", "미끌", "자빠", "밟기", "밟은", "밟고", "밟아", "밟았", "밟는"]] },
  { word: "버스 놓치기", kind: "scene", hint: "scene", level: "normal", clue: "치", accept: ["떠나는 버스 쫓아가기"], keys: [["버스"], ["놓치", "놓쳤", "놓친", "놓쳐", "쫓아", "쫓는", "따라가", "따라잡", "떠나", "떠난", "못타", "못탄", "못탔", "지각", "쫓았", "따라갔", "떠났"]] },
  { word: "눈사람 만들기", kind: "scene", hint: "action", level: "easy", clue: "만", accept: ["눈 굴려서 눈사람 만들기"], keys: [["눈사람"], ["만들", "만든", "만드", "굴리", "굴려", "쌓기", "쌓는", "쌓았"]] },
  { word: "무인도에 갇히기", kind: "scene", hint: "scene", level: "easy", clue: "히", accept: ["무인도", "무인도에 혼자 남기"], keys: [["무인도", "외딴섬", "섬"], ["갇히", "갇힌", "갇혀", "갇혔", "조난", "표류", "고립", "혼자", "남겨"]] },
  { word: "줄다리기", kind: "scene", hint: "action", level: "easy", clue: "리", accept: ["줄 당기기"], keys: [["줄다리기", "줄당기", "줄을당기"]] },
  { word: "바람에 우산 뒤집히기", kind: "scene", hint: "scene", level: "normal", clue: "뒤", accept: ["우산이 뒤집어지다"], keys: [["우산"], ["뒤집", "날아가", "날아간", "망가", "바람", "태풍", "날아갔"]] },
  { word: "번지점프하기", kind: "scene", hint: "action", level: "normal", clue: "지", accept: ["번지점프"], keys: [["번지점프", "번지"]] },
  { word: "새똥 맞기", kind: "scene", hint: "scene", level: "normal", clue: "맞", accept: ["머리에 새똥 맞기"], keys: [["새똥", "비둘기똥", "새가똥", "비둘기가똥", "새한테똥"], ["맞기", "맞은", "맞는", "맞았", "맞고", "맞다", "머리", "떨어"]] },
  { word: "생일 촛불 끄기", kind: "scene", hint: "action", level: "easy", clue: "끄", accept: ["촛불 끄기", "생일 축하"], keys: [["촛불", "초불", "케이크", "케익"], ["끄기", "끄는", "끄다", "끈다", "불기", "부는", "불어", "껐다", "불었"]] },
  { word: "낚시로 장화 낚기", kind: "scene", hint: "scene", level: "normal", clue: "로", accept: ["낚싯줄에 걸린 장화"], keys: [["장화", "신발", "부츠", "구두"], ["낚시", "낚싯", "낚기", "낚는", "낚은", "낚아", "낚았", "건지", "건져", "건졌"]] },
  { word: "풍선 놓치기", kind: "scene", hint: "scene", level: "easy", clue: "놓", accept: ["풍선 날아가기"], keys: [["풍선"], ["놓치", "놓친", "놓쳐", "놓쳤", "날아가", "날아간", "날려", "날리", "날아갔", "날렸"]] },
  { word: "별똥별에 소원 빌기", kind: "scene", hint: "scene", level: "normal", clue: "빌", accept: ["별똥별 보고 소원 빌기"], keys: [["별똥별", "유성", "별"], ["소원", "빌기", "비는", "기도", "빌었"]] },
  { word: "팔씨름하기", kind: "scene", hint: "action", level: "normal", clue: "름", accept: ["팔씨름"], keys: [["팔씨름"]] },
  { word: "달에 깃발 꽂기", kind: "scene", hint: "scene", level: "easy", clue: "꽂", accept: ["달 착륙", "달 탐사"], keys: [["달", "달나라", "달표면"], ["깃발", "국기", "태극기", "착륙"]] },
  { word: "벌떼한테 쫓기기", kind: "scene", hint: "scene", level: "normal", clue: "한", accept: ["벌한테 쫓기기"], keys: [["벌떼", "꿀벌", "말벌", "벌집", "벌"], ["쫓기", "쫓겨", "쫓긴", "쫓아", "쫓는", "도망", "공격", "쏘이", "쏘여", "쏘인", "쫓았", "쏘였"]] },
  { word: "마시멜로 굽기", kind: "scene", hint: "action", level: "normal", clue: "굽", accept: ["모닥불에 마시멜로 굽기"], keys: [["마시멜로", "마시맬로", "마쉬멜로"], ["굽기", "굽는", "굽고", "구워", "구운", "모닥불", "캠프파이어", "구웠"]] },
  { word: "아이스크림 떨어뜨리기", kind: "scene", hint: "scene", level: "easy", clue: "뜨", accept: ["아이스크림 흘리기"], keys: [["아이스크림", "아이스콘"], ["떨어", "떨군", "떨구", "흘리", "흘린", "쏟은", "쏟기", "쏟았", "쏟아", "떨궜", "흘렸"]] },
  { word: "침대에서 떨어지기", kind: "scene", hint: "scene", level: "normal", clue: "떨", accept: ["자다가 침대에서 떨어지기"], keys: [["침대"], ["떨어", "굴러", "구르", "굴렀"]] },
  { word: "주사 맞고 울기", kind: "scene", hint: "scene", level: "normal", clue: "고", accept: ["주사 맞기"], keys: [["주사"], ["울기", "우는", "울어", "울고", "운다", "눈물", "맞기", "맞는", "맞고", "맞아", "맞다", "무서", "울었"]] },
  { word: "롤러코스터 타기", kind: "scene", hint: "action", level: "easy", clue: "타", accept: ["롤러코스터"], keys: [["롤러코스터", "롤코", "청룡열차"]] },
  { word: "열기구 타기", kind: "scene", hint: "action", level: "easy", clue: "타", accept: ["열기구"], keys: [["열기구"]] },
  { word: "결혼식 올리기", kind: "scene", hint: "scene", level: "normal", clue: "올", accept: ["결혼식", "신랑 신부"], keys: [["결혼", "웨딩", "신랑과신부"]] },
  { word: "빨래 널기", kind: "scene", hint: "action", level: "easy", clue: "널", accept: ["빨래 말리기"], keys: [["빨래", "빨랫줄", "세탁물", "옷"], ["널기", "너는", "널고", "널어", "널린", "말리", "말린", "널었", "말렸"]] },
  { word: "전구 갈기", kind: "scene", hint: "action", level: "normal", clue: "갈", accept: ["전구 바꾸기"], keys: [["전구", "전등", "형광등"], ["갈기", "전구가는", "전구를가는", "갈아", "갈고", "교체", "바꾸", "바꿔", "끼우", "갈았", "바꿨", "끼웠"]] },
  { word: "잠자리채로 나비 잡기", kind: "scene", hint: "action", level: "normal", clue: "잡", accept: ["나비 잡기"], keys: [["나비"], ["잡기", "잡는", "잡아", "잡으", "잠자리채", "채집", "잡았"]] },
  { word: "눈싸움하기", kind: "scene", hint: "action", level: "normal", clue: "움", accept: ["눈싸움"], keys: [["눈싸움", "눈던지", "눈을던지"]] },
  { word: "공으로 유리창 깨기", kind: "scene", hint: "scene", level: "normal", clue: "깨", accept: ["야구공으로 창문 깨기"], keys: [["유리", "창문"], ["깨기", "깨는", "깨다", "깨뜨", "깨트", "깨진", "깨졌", "깨고", "깨먹", "박살", "깼다"]] },

  { word: "토끼와 거북이", kind: "tale", hint: "fairytale", level: "easy", clue: "와", accept: ["토끼와 거북이의 경주"], keys: [["토끼"], ["거북"]] },
  { word: "인어공주", kind: "tale", hint: "fairytale", level: "easy", clue: "공", accept: ["인어"], keys: [["인어"]] },
  { word: "소 잃고 외양간 고치기", kind: "tale", hint: "proverb", level: "hard", clue: "치", accept: ["소 잃고 외양간 고친다"], keys: [["소", "황소", "송아지"], ["외양간", "외양깐", "마구간"], ["잃고", "잃은", "잃어", "고치", "고친", "고쳐", "수리", "잃었", "고쳤"]] },
  { word: "누워서 떡 먹기", kind: "tale", hint: "proverb", level: "normal", clue: "먹", accept: ["누워서 떡 먹는다"], keys: [["떡", "떡먹"], ["누워", "누운", "누웠"]] },
  { word: "하늘의 별 따기", kind: "tale", hint: "proverb", level: "normal", clue: "의", accept: ["하늘에서 별 따기"], keys: [["별"], ["따기", "따는", "딴다", "따고", "따려", "따다", "땄다"]] },
  { word: "고래 싸움에 새우 등 터진다", kind: "tale", hint: "proverb", level: "normal", clue: "등", accept: ["고래 싸움에 새우 등 터지기"], keys: [["고래"], ["새우"]] },
  { word: "피노키오", kind: "tale", hint: "fairytale", level: "easy", clue: "오", accept: ["코가 길어진 피노키오"], keys: [["피노키오"]] },
  { word: "임금님 귀는 당나귀 귀", kind: "tale", hint: "fairytale", level: "easy", clue: "는", accept: ["당나귀 귀 임금님"], keys: [["임금", "왕", "왕님"], ["당나귀", "귀"]] },
  { word: "신데렐라", kind: "tale", hint: "fairytale", level: "easy", clue: "라", accept: ["유리 구두"], keys: [["신데렐라", "유리구두"]] },
  { word: "우물 안 개구리", kind: "tale", hint: "proverb", level: "easy", clue: "안", accept: ["우물 속 개구리"], keys: [["우물"], ["개구리"]] },
  { word: "돼지 목에 진주 목걸이", kind: "tale", hint: "proverb", level: "normal", clue: "에", accept: ["돼지 목에 진주"], keys: [["돼지"], ["목걸이", "진주"]] },
  { word: "고양이 목에 방울 달기", kind: "tale", hint: "proverb", level: "normal", clue: "달", accept: ["고양이 방울 달기"], keys: [["고양이", "냥이", "야옹이"], ["방울"], ["목", "달기", "다는", "단", "달린", "달아", "쥐"]] },
  { word: "백설공주", kind: "tale", hint: "fairytale", level: "normal", clue: "공", accept: ["백설공주와 일곱 난쟁이", "독사과"], keys: [["백설", "독사과", "일곱난쟁이", "일곱난장이"]] },
  { word: "개미와 베짱이", kind: "tale", hint: "fairytale", level: "normal", clue: "와", accept: ["베짱이와 개미"], keys: [["개미"], ["베짱이", "배짱이", "메뚜기", "여치"]] },
  { word: "황금알을 낳는 거위", kind: "tale", hint: "fairytale", level: "easy", clue: "을", accept: ["황금알 낳는 닭"], keys: [["거위", "오리", "닭", "암탉"], ["황금알", "금알", "황금달걀", "금달걀"]] },
  { word: "계란으로 바위 치기", kind: "tale", hint: "proverb", level: "easy", clue: "치", accept: ["달걀로 바위 치기"], keys: [["계란", "달걀"], ["바위", "돌"]] },
  { word: "밑 빠진 독에 물 붓기", kind: "tale", hint: "proverb", level: "normal", clue: "진", accept: ["깨진 항아리에 물 붓기"], keys: [["독", "항아리", "장독"], ["붓기", "붓는", "부어", "붓다", "채우", "부었", "채웠"], ["밑빠진", "밑", "깨진", "구멍", "새는"]] },
  { word: "라푼젤", kind: "tale", hint: "fairytale", level: "normal", clue: "젤", accept: ["탑에 갇힌 라푼젤"], keys: [["라푼젤", "라푼첼"]] },
];

const POLITE_ENDING = /(?:입니다|이에요|예요|인가요|이죠|이요|죠|요)$/;
const PARTICLES = "들이|들은|들을|들|이랑|이|가|은|는|을|를|도|의|와|과|랑|에게|에서|에|한테|님|만|위에|부터|까지|처럼";
const ENDINGS = "입니다|이에요|예요|에요|네요|인가요|이죠|이요|죠|요";
const HANGUL = "[가-힣]";
const WHOLE_TAIL = new RegExp(`^(?:${PARTICLES})?(?:${ENDINGS})?$`, "u");
const LEADING_PARTICLE = new RegExp(`^(?:${PARTICLES})`, "u");

export function normalizeAnswer(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

const tokensOf = (text: string): string[] => text.normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function holdsKey(tokens: readonly string[], key: string, siblings: readonly string[]): boolean {
  if (key.length > 1) return tokens.some((token, index) => token.includes(key) || tokens.slice(index).join("").startsWith(key));
  return tokens.some((token) => {
    if (!token.startsWith(key)) return false;
    const rest = token.slice(key.length);
    const afterParticle = rest.replace(LEADING_PARTICLE, "");
    return WHOLE_TAIL.test(rest) || siblings.some((other) => other !== key && (rest.startsWith(other) || afterParticle.startsWith(other)));
  });
}

function heldGroups({ keys = [] }: AnswerWord, text: string): boolean[] {
  const tokens = tokensOf(text);
  const siblings = keys.flat();
  return keys.map((group) => group.some((key) => holdsKey(tokens, key, siblings)));
}

export function isSameAnswer(entry: AnswerWord, text: string): boolean {
  const given = normalizeAnswer(text);
  if (given === "") return false;
  const answers = [entry.word, ...entry.accept].map(normalizeAnswer);
  if (answers.includes(given) || answers.includes(given.replace(POLITE_ENDING, ""))) return true;
  const held = heldGroups(entry, text);
  return held.length > 0 && held.every(Boolean);
}

export function isNearAnswer(entry: AnswerWord, text: string): boolean {
  return !isSameAnswer(entry, text) && heldGroups(entry, text).some(Boolean);
}

export function mentionsAnswer({ word, accept, keys = [] }: AnswerWord, text: string): boolean {
  const joined = normalizeAnswer(text);
  return [word, ...accept, ...keys.flat()].map(normalizeAnswer).some((answer) => {
    if (answer.length > 1) return joined.includes(answer);
    return new RegExp(`(?:^|(?!${HANGUL}).)${answer}(?=$|(?!${HANGUL}).|(?:${PARTICLES}|${ENDINGS}))`, "u").test(text.normalize("NFC"));
  });
}

export const findMuseWord = (word: string): DrawingWord | undefined => MUSE_WORDS.find((entry) => entry.word === word);

export function lettersShown(word: string, step: HintStep): string {
  const clue = step === "letter" ? findMuseWord(word)?.clue : undefined;
  return [...word].map((letter) => (letter === " " || letter === clue ? letter : "○")).join("");
}

export function pickMuseWords(count: number, recent: readonly string[], random: () => number, kinds: readonly WordKind[] = []): DrawingWord[] {
  const picked: DrawingWord[] = [];
  for (let index = 0; index < count; index++) {
    const kind = kinds[index];
    const left = MUSE_WORDS.filter((entry) => !picked.includes(entry) && (kind === undefined || entry.kind === kind));
    const fresh = left.filter(({ word }) => !recent.includes(word));
    const pool = fresh.length > 0 ? fresh : left;
    const entry = pool[Math.floor(random() * pool.length)];
    if (entry) picked.push(entry);
  }
  return picked;
}
