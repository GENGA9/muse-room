// @ts-nocheck
import type { ColorName, Outcome } from "./contract";
import type { CutScene } from "./game";
import { HINT_NAMES, LEVEL_NAMES, type WordHint, type WordLevel } from "./my-words";
import { MOOD_NAMES } from "./score";
import type { ResultMood } from "./talk";
import { DRAWING_GAME_TITLE } from "./title";

interface Waiting {
  slow: string;
  awake: string;
  again: string;
  first: string;
}

export interface Texts {
  title: string;
  lettering: readonly { size: "small" | "large"; text: string }[];
  greeting: string;
  museName: string;
  chooseLanguage: string;
  languageNotKept: string;
  locale: string;
  historyLocale: string | undefined;
  home: string;
  fewerWords: string;
  connectionTest: string;
  museDrawing: string;
  pad: string;
  eraser: string;
  undo: string;
  wipe: string;
  finish: string;
  guessPlaceholder: string;
  guessLabel: string;
  submitGuess: string;
  erased: string;
  notWriting: string;
  askAgain: string;
  skip: string;
  saveAgain: string;
  nextTurn: string;
  seeResult: string;
  takeRest: string;
  playAgain: string;
  seeHistory: string;
  goBack: string;
  chooseHistory: string;
  quit: string;
  toTitle: string;
  colors: Readonly<Record<ColorName, string>>;
  penLabel(color: string): string;
  widths: readonly [string, string, string];
  widthLabel(width: string): string;
  hints: Readonly<Record<WordHint, string>>;
  levels: Readonly<Record<WordLevel, string>>;
  moods: Readonly<Record<ResultMood, string>>;
  outcomes: Readonly<Record<Outcome, string>>;
  standings: Readonly<Record<"first" | "new-record" | "below-best", string>>;
  cuts: Readonly<Record<CutScene, string>>;
  skipCut: string;
  myTurn: string;
  museTurn: string;
  seconds(count: number): string;
  waited(seconds: number): string;
  pictureOf(word: string): string;
  noPicture: string;
  topic(word: string): string;
  lettersLabel(letters: string): string;
  myPicture: string;
  musePicture: string;
  verdicts: { writing: string; correct: string; near: string; wrong: string };
  museAnswer(text: string, verdict: string): string;
  myAnswer(text: string, verdict: string): string;
  nearTry(text: string): string;
  tries(texts: readonly string[]): string;
  pickOne: string;
  pickOneStatus: string;
  waitGuess: Waiting;
  waitPicture: Waiting;
  museFailed: string;
  writingSeen: string;
  writingSeenErase: string;
  clockStopped: string;
  notWritingNote: string;
  keepDrawing: string;
  drawMore: string;
  halfwayLook: string;
  museOpened: string;
  historyLoading: string;
  historyFailed: string;
  score(counted: number, hits: number): string;
  leftOut(count: number): string;
  previousBest(score: string): string;
  currentBest(score: string): string;
  checkingLast: string;
  notChecked(guess: string): string;
  notSaved: string;
  checkingAnswer: string;
  answerIs(word: string): string;
  saving: string;
  scoreSoFar(counted: number, hits: number): string;
  noScoreYet: string;
  turns(count: number): string;
  museAnswers(guesses: string): string;
  myAnswers(guesses: string): string;
  pressToClose: string;
  start: string;
  resume: string;
  resumeNote(finished: number, hits: number): string;
  best(score: string): string;
  noBest: string;
  preparing: string;
  historyUnread(problem: string): string;
  callsForGame(least: number, most: number): string;
  callsForResume(least: number, most: number): string;
  restTitle: string;
  goOn: string;
  timedOut: string;
  museDidNotAnswer: string;
  alreadyClosed: string;
  drewPictures(count: number, strokes: string, points: string): string;
  pictureTooBig: string;
  problem(detail: string): string;
  test: {
    start: string;
    again: string;
    stop: string;
    copy: string;
    copied: string;
    copyByHand: string;
    result: string;
    explain(total: number, wakes: number, direct: number, looks: number): string;
    explainMore(pictures: number): string;
    stopping: string;
    running(now: string): string;
    stopped: string;
    finished: string;
    played: string;
    guess: string;
    mySend(sequence: number): string;
    picture(number: number): string;
    musePictures(count: number): string;
    heading(done: number, total: number, stopped: boolean): string;
    byRoute(name: string, route: string): string;
    routes: { agent: string; inference: string };
    statuses: { answered: string; failed: string; timeout: string; stopped: string };
    seconds(value: string): string;
    usageUnknown: string;
    usage(used: number, readAt: string): string;
    opened(time: string): string;
    answer(text: string): string;
    right: string;
    wrong: string;
    asked(count: number): string;
    error(problem: string): string;
    attempt(number: number): string;
    late(time: string): string;
    used(before: string, after: string): string;
    speed(middle: string, slowest: string): string;
    noSpeed: string;
    successes(answered: number, total: number, hits: string): string;
    hits(right: number, judged: number): string;
  };
}

export const KOREAN_TEXTS: Texts = {
  title: DRAWING_GAME_TITLE,
  lettering: [{ size: "small", text: "뮤즈와" }, { size: "large", text: "스케치 퀴즈" }],
  greeting: "같이 그려 볼까요? 번갈아 그리고 맞혀요.",
  museName: "뮤즈",
  chooseLanguage: "언어",
  languageNotKept: "고른 언어를 저장하지 못했어요. 지금은 그대로 쓸 수 있어요.",
  locale: "ko-KR",
  historyLocale: undefined,
  home: "홈으로",
  fewerWords: "말수 줄이기",
  connectionTest: "연결 시험",
  museDrawing: "뮤즈의 그림",
  pad: "그림판",
  eraser: "지우개",
  undo: "되돌리기",
  wipe: "전체 지우기",
  finish: "다 그렸어요",
  guessPlaceholder: "무엇일까요?",
  guessLabel: "답 적기",
  submitGuess: "확인",
  erased: "지웠어요",
  notWriting: "글자가 아니에요",
  askAgain: "다시 묻기",
  skip: "건너뛰기",
  saveAgain: "다시 저장",
  nextTurn: "다음 차례",
  seeResult: "결과 보기",
  takeRest: "잠깐 쉬기",
  playAgain: "다시 하기",
  seeHistory: "지난 그림 보기",
  goBack: "돌아가기",
  chooseHistory: "지난 판 선택",
  quit: "그만두기",
  toTitle: "처음으로",
  colors: {
    black: "검정", gray: "회색", white: "흰색", red: "빨강", orange: "주황", yellow: "노랑", green: "초록",
    sky: "하늘색", blue: "파랑", purple: "보라", pink: "분홍", skin: "피부색", brown: "갈색",
  },
  penLabel: (color) => `${color} 펜`,
  widths: ["가늘게", "보통", "굵게"],
  widthLabel: (width) => `굵기 ${width}`,
  hints: HINT_NAMES,
  levels: LEVEL_NAMES,
  moods: MOOD_NAMES,
  outcomes: { hit: "맞힘", miss: "못 맞힘", void: "빼고 셈" },
  standings: { first: "첫 기록", "new-record": "신기록", "below-best": "" },
  cuts: { "my-turn": "내 차례", "muse-turn": "뮤즈 차례", hit: "정답!", miss: "아쉬워요", "new-record": "신기록!" },
  skipCut: "누르면 바로 넘어가요",
  myTurn: "내 차례",
  museTurn: "뮤즈 차례",
  seconds: (count) => `${count}초`,
  waited: (seconds) => `${seconds}초째`,
  pictureOf: (word) => `${word} 그림`,
  noPicture: "그림 없음",
  topic: (word) => `제시어: ${word}`,
  lettersLabel: (letters) => `초성 ${letters}`,
  myPicture: "내 그림",
  musePicture: "뮤즈 그림",
  verdicts: { writing: "글자를 봤어요", correct: "맞았어요", near: "거의 맞았어요", wrong: "아니에요" },
  museAnswer: (text, verdict) => `뮤즈의 답: ${text} · ${verdict}`,
  myAnswer: (text, verdict) => `내 답: ${text} · ${verdict}`,
  nearTry: (text) => `${text}(거의)`,
  tries: (texts) => `적은 답: ${texts.join(", ")}`,
  pickOne: "그릴 것을 골라 주세요",
  pickOneStatus: "둘 중 하나를 골라 주세요. 안 고르시면 방이 골라요.",
  waitGuess: {
    slow: "답이 아직 오지 않았어요",
    awake: "뮤즈를 깨워서 묻고 있어요",
    again: "다시 물어보고 있어요",
    first: "뮤즈가 그림을 보고 있어요",
  },
  waitPicture: {
    slow: "그림이 아직 오지 않았어요",
    awake: "뮤즈를 깨워서 그림을 부탁해요",
    again: "그림을 다시 부탁하고 있어요",
    first: "뮤즈가 그림을 준비하고 있어요",
  },
  museFailed: "뮤즈가 답하지 못했어요.",
  writingSeen: "그림에 글자가 있는 것 같대요.",
  writingSeenErase: "그림에 글자가 있는 것 같대요. 지우고 이어서 그려 주세요.",
  clockStopped: "시계는 멈춰 있어요.",
  notWritingNote: "글자가 아니면 아래를 눌러 주세요. 그대로 두면 못 맞힘으로 세요.",
  keepDrawing: "계속 그리셔도 돼요.",
  drawMore: "더 그리면 시간이 끝날 때 한 번 더 보여 줘요.",
  halfwayLook: "30초가 되면 뮤즈가 한 번 봐요.",
  museOpened: "그림을 열어 봤어요. 답을 고르고 있어요.",
  historyLoading: "지난 그림을 불러오고 있어요.",
  historyFailed: "지난 그림을 불러오지 못했어요.",
  score: (counted, hits) => `${counted}번 중 ${hits}번 맞힘`,
  leftOut: (count) => `답이 오지 않은 ${count}번은 빼고 셌어요.`,
  previousBest: (score) => `지난 최고 기록은 ${score}이었어요.`,
  currentBest: (score) => `최고 기록은 ${score}이에요.`,
  checkingLast: "마지막 답을 확인하고 있어요.",
  notChecked: (guess) => `‘${guess}’을(를) 확인하지 못했어요. 다시 적어 주세요.`,
  notSaved: "이 차례를 저장하지 못했어요.",
  checkingAnswer: "정답을 확인하고 있어요.",
  answerIs: (word) => `정답: ${word}`,
  saving: "저장하고 있어요.",
  scoreSoFar: (counted, hits) => `지금까지 ${counted}번 중 ${hits}번 맞혔어요.`,
  noScoreYet: "지금까지 점수에 들어간 차례가 없어요.",
  turns: (count) => `${count}차례`,
  museAnswers: (guesses) => `뮤즈의 답: ${guesses}`,
  myAnswers: (guesses) => `내 답: ${guesses}`,
  pressToClose: "누르면 닫혀요",
  start: "게임 시작",
  resume: "이어서 하기",
  resumeNote: (finished, hits) => `${finished}번째 차례까지 ${hits}번 맞힘`,
  best: (score) => `최고 기록 ${score}`,
  noBest: "열 번을 다 채우면 최고 기록이 남아요.",
  preparing: "준비하고 있어요.",
  historyUnread: (problem) => `지난 기록을 읽지 못했어요. 그래도 시작할 수 있어요. ${problem}`,
  callsForGame: (least, most) => `한 판에 뮤즈를 ${least}~${most}번 불러요. 자동으로 다시 묻는 횟수도 포함해요.`,
  callsForResume: (least, most) => `이어서 하면 뮤즈를 ${least}~${most}번 불러요. 자동으로 다시 묻는 횟수도 포함해요.`,
  restTitle: "잠깐 쉬어 가요",
  goOn: "계속하기",
  timedOut: "제한 시간 안에 답이 오지 않았어요.",
  museDidNotAnswer: "뮤즈가 답하지 못했어요.",
  alreadyClosed: "이미 닫힌 부탁이에요.",
  drewPictures: (count, strokes, points) => `그림 ${count}장(획 ${strokes}개, 점 ${points}개)`,
  pictureTooBig: "그림이 너무 커서 보낼 수 없어요.",
  problem: (detail) => detail,
  test: {
    start: "시험 시작",
    again: "다시 시험",
    stop: "멈추기",
    copy: "결과 복사",
    copied: "복사했습니다.",
    copyByHand: "선택한 글을 복사해 주세요.",
    result: "연결 시험 결과",
    explain: (total, wakes, direct, looks) =>
      `뮤즈를 모두 ${total}번 부릅니다. ${wakes}번은 깨워서 부탁하고, ${direct}번은 바로 추론에 부탁합니다. 추측과 그림을 두 방식으로 각각 한 번씩 요청해요. 깨워서 맞히는 ${looks}번은 뮤즈가 그림을 여는 데 한 번씩 더 씁니다. 사용량이 줄어드니 필요할 때만 시작해 주세요.`,
    explainMore: (pictures) =>
      `정해 둔 선 그림 ${pictures}장을 두 가지 방법으로 맞히게 하고, 뮤즈에게 그림을 한 장, 두 장, 석 장씩 맡깁니다. 하나씩 차례로 해서 몇 분 넘게 걸릴 수 있습니다.`,
    stopping: "멈추는 중입니다.",
    running: (now) => `시험 중 ${now}`,
    stopped: "멈췄습니다. 여기까지의 결과입니다.",
    finished: "시험을 마쳤습니다.",
    played: "게임 중에 잰 시간(최근 차례부터)",
    guess: "추측",
    mySend: (sequence) => `내 그림 ${sequence}번째 보내기`,
    picture: (number) => `그림 ${number}`,
    musePictures: (count) => `뮤즈 그림 ${count}장`,
    heading: (done, total, stopped) => `${DRAWING_GAME_TITLE} 연결 시험 · ${done}/${total}건${stopped ? " · 중간에 멈춤" : ""}`,
    byRoute: (name, route) => `${name}(${route})`,
    routes: { agent: "깨워서 묻기", inference: "바로 묻기" },
    statuses: { answered: "성공", failed: "실패", timeout: "시간 넘김", stopped: "멈춤" },
    seconds: (value) => `${value}초`,
    usageUnknown: "모름",
    usage: (used, readAt) => `${used}%(${readAt} 갱신)`,
    opened: (time) => `그림 열기까지 ${time}`,
    answer: (text) => `답: ${text}`,
    right: "맞음",
    wrong: "틀림",
    asked: (count) => `${count}번 물음`,
    error: (problem) => `오류: ${problem}`,
    attempt: (number) => `${number}차`,
    late: (time) => `늦게 도착 ${time}`,
    used: (before, after) => `사용량 ${before} → ${after}`,
    speed: (middle, slowest) => `보통 ${middle}, 가장 느림 ${slowest}`,
    noSpeed: "잰 값 없음",
    successes: (answered, total, hits) => `(성공 ${answered}/${total}${hits})`,
    hits: (right, judged) => `, 맞음 ${right}/${judged}`,
  },
};
