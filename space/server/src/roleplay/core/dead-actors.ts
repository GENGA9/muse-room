import type { PresentationCharacter } from './presentation';
import type { ActorSegment } from './reply';
import { nameLength } from './speaker';

export interface DeadAction {
  character: PresentationCharacter;
  sentence: string;
}

export interface NamedPerson {
  character: PresentationCharacter;
  watched: boolean;
}

interface Mention {
  character: PresentationCharacter;
  start: number;
  role: 'subject' | 'topic' | 'companion' | 'body' | 'revealed';
  after: string;
}

interface Sentence {
  text: string;
  original: string;
  framed: boolean;
  nearBody: boolean;
}

type NameIndex = ReturnType<typeof nameIndex>;

const MAX_QUOTED_SENTENCE = 80;
const FINAL_N = 4;
const FINAL_SS = 20;
const HANGUL_FIRST = 0xac00;
const HANGUL_LAST = 0xd7a3;
const WORD = '\\p{L}\\p{N}';

const QUOTED = /“[^”\n]*”|"[^"\n]*"|「[^」\n]*」|『[^』\n]*』|‘[^’\n]*’/gu;
const SENTENCE = /[^.!?。\n]+[.!?。]*/gu;

const EVERYDAY_WORDS: ReadonlySet<string> = new Set([
  '소', '이', '그', '저', '나', '너', '내', '네', '수', '손', '눈', '말', '길', '문', '물', '불', '비', '피', '해', '달', '별', '신', '왕', '적', '형',
  '딸', '개', '새', '쥐', '배', '팔', '발', '목', '몸', '잔', '칼', '총', '활', '산', '강', '섬', '집', '방', '벽', '차', '술', '밥', '옷', '병', '독', '돈',
  '일', '시', '때', '곳', '것', '류', '유리', '미소', '바다', '하늘', '사랑', '나무', '구름', '노을', '이슬', '보라', '하나', '모두', '소리', '아이', '우리',
]);

const HONORIFIC = '(?:\\s?(?:선생님|선생|선배|씨|군|양|님|짱|쨩|녀석))?';
const PERSON_WORD = '당신|너|나|그녀|그|누군가|두 사람|둘|모두|우리|일행|상대|소년|소녀|학생|남자|여자|아이';
const COMPANION = '(?:와|과|이랑|랑|하고)';
const BODY = '이마|뺨|볼|턱|눈매|걸음걸이|걸음|구두 소리|손끝|손가락|손목|손|목|어깨|눈동자|눈꺼풀|눈썹|눈빛|눈|시선|입술|입꼬리|입|고개|목소리|발소리|발걸음|발|다리|얼굴|표정|숨소리|숨결|숨|호흡|등';
const NATURE = '바람|숲|빛|밤|공기|파도|침묵|정적|비|안개|소리|단말기|하늘|바다|시간|어둠|햇빛|햇살|불빛|섬';

const DEATH = /죽(?![이인일임여였을])|사망|숨[진져졌지]|숨을 거[두둔둬]|숨이 (?:끊|멎|멈)|목숨을 잃|절명|시신|시체|주검|유해|유골|유품|무덤|영정|식은(?!땀)|식어|핏기[ 가-힣]{0,3}(?:없|잃|가신)|흰 천|늘어[진져]|빈자리|살아 ?있(?:었|다면|을|던)|살아생전|희생자|피해자/u;
const LIFELESS = /오르내리지|숨을 쉬지|숨결이 없|맥박|맥이 |맥을 |체온|미동|움직이지 않|꿈쩍|굳어 있|눈을 감겨|초점(?:을|이) (?:잃|없)|총상|관통|구멍이|검붉|핏자국|피 웅덩이|피웅덩이/u;
const FRAME = /기억|떠오[르른]|떠올|회상|추억|생각[이 ]{0,2}[나난났]|그리[워웠]|그립|보고 싶|상상|환각|환영|환청|허깨비|헛것|망상|착각|꿈(?![틀쩍])|유령|망령|영혼|혼령|귀신|주마등|생전|예전|옛날|옛 |그날|그때|그 시절|며칠 전|[날달주간흘틀년] 전|\d+일 전|작년|재작년|지난해|첫날|입학식|어제의|어젯밤|눈을 감으면|거울 속|열에 들뜬|연기처럼|신기루|지난(?:번|날|밤|주| 며칠| 사흘| 이틀| 여름| 겨울| 봄| 가을)|언젠가|(?:귓가|귓전)에(?:서)? ?(?:맴|남|아른|되|선)|머릿속|뇌리|마음속|아른|눈에 선|소문|방송(?:에서|에 따르)|(?:사진|영상|화면|그림|녹음|녹화|일기|일기장|편지|메모|쪽지|수첩|녹음기)(?:\s?(?:속|안|에서|에는|에 ))/u;
const HABIT_OR_PAST = /(?:^|\s)(?:늘|항상|언제나|자주|종종|처음|처음으로|마지막으로|마지막까지|한때|아까|어제|그제|(?<!기 |기도 |기는 )전에|매일|원래|평소)(?=\s|$|[가-힣]*\s)|적이 |곤 /u;
const HYPOTHETICAL = /[가-힣]을 (?:것|텐|거|수도|지도)|[았었였했갔왔]을|[다더]라?면|이라면|것 ?(?:만 )?같|것만 같|듯했|듯하|것처럼|양 (?:느껴|보)|리가 없|을까|ㄹ까|려나/u;
const HEARSAY = /[다라]고\s*(?:한다|했다|들었|들은|전해|알려|알고|적혀|쓰여|믿|생각)|[다라]는 (?:말|소문|이야기|얘기|소식|기록|사실|생각|글|문장)|단다$|[다라]며 (?:수군|떠들)/u;
const REPORTED = /[가-힣][다라자냐]고(?=\s|$)|[다라]는 /u;
const PLUPERFECT = /[가-힣]었었|[갔왔했났섰]었/u;
const NEGATED = /^(?:않|못했|못한|못하|없)|지(?:도|는|조차)?\s?(?:않|못|말)/u;
const DEPARTED = /^(?:떠났|떠난|사라졌|사라진|사라지|없|없는|누워|누운|누웠|쓰러[져졌진]|엎어[져진]|널브러|묻혀|묻힌|묻혔|잠든$|잠들어|실려|실종)/u;
const LEFT_BEHIND = /^(?:남[긴겨겼]|준$|주고 간|건넨$|건네준$|쥐여|떨어뜨린$|떨어트린$|흘린$|버린$|버리고$|숨긴$|감춘$|쓴$|적은$|적어|만든$|그린$|알려|가르쳐|말한$|말해$|부탁한$|맡긴$|맡기고$|빌려|챙겨|두고$|놓고$|지킨$|구한$|찾은$|좋아한$|좋아하는$|아끼는$|있는$|있던$|아니|아닌$)/u;
const EXEMPT = /^(?:떠오|떠올|생각|기억|그리[워운]|남[는아았]|잊|스[치친쳐쳤]|맴[도돈돌]|아른|발견|보[인이였](?!고)|들[리린렸](?!고)|놓[이인였]|식[는어]|굳|의미|뜻|느껴|되|된|불리|불린|적히|적힌|쓰인|올라 있|사라|떠나|떠난|죽|숨지|숨진|흐르|흐른|흘러|늘어|썩|잠든|잠들|걱정|궁금|난$|난다|없)/u;
const HELD_STATE = /^(?:감|뜨|벌리|쥐|들|입|신|메|차|끼|걸|쓰|안|품|물|베|두르|향하|하|흘리|떨구|늘어뜨리|기대)고$/u;

const STEMS = [
  '걷', '걸어', '걸었', '달려', '달리', '달렸', '뛰', '내달', '다가[가오와왔갔서섰선온간]', '물러', '돌아[서섰선보본봤왔오온]', '들어[서섰선오온왔가간갔]', '나[오왔온서섰선갔가간]', '일어[나난났서섰선]',
  '앉', '기대', '멈[추춰췄춘]', '따라[오왔온가갔간붙왔]', '뒤[따쫓]', '쫓', '도망[치쳤친가갔간]', '달아[나났난]', '숨었', '숨어', '움직', '기어', '뛰쳐', '잡(?:고|았|으|아|는)', '붙잡', '움켜', '쥐었', '쥔다',
  '들었', '들고', '들어 ?올', '들며', '들더니', '말(?:했|하|한다|을 ?[걸꺼건])', '물었', '묻(?:고|는|더니|자)', '대답[하했한]', '외[치쳤친]', '소리[치쳤친]', '속삭', '중얼', '[불부][렀르른]', '웃(?!음)', '미소[지짓]', '지[었으]', '짓', '찡그', '울었', '울고', '울며', '흐느',
  '노려', '바라[보봤본]', '쳐다', '쏘아', '응시[하했한]', '끄덕', '저었', '가로저', '흘끗', '흘긋', '힐끗', '갖다', '달라붙', '솟구', '거두', '거뒀', '동여', '젓', '숙[이였인]', '돌[리렸린]', '기울', '갸웃', '깨물', '내쉬', '내쉰', '들이쉬', '몰아쉬', '헐떡', '삼[키켰킨]', '내밀', '내민', '건넸', '건네(?!준)', '던[지졌진]', '휘[두둘]', '겨[누눴눈]',
  '찌르', '찔렀', '베었', '벴', '쏘았', '쏘[고며자]', '쐈', '쏜', '당[기겼긴]', '밀[었치쳤어]', '막[았아는고]', '두드', '두들', '열(?:었|고|며|자|더니|어)', '연다', '닫', '꺼[내냈낸]', '집[어었]', '주[워웠]', '뽑', '펼[치쳤친]', '묶', '손짓', '눈짓', '가리[키켰킨]', '으쓱',
  '싸[우웠운]', '공격[하했한]', '덤[벼비볐빈]', '지켜[보봤본]', '안내[하했한]', '이끌', '끌어', '끌고', '도왔', '도와', '돕', '합류[하했한]', '동행[하했한]', '기다[리렸린]', '서성', '섰다', '서[서더]', '시작했', '마[시셨신]', '먹[었고는으]', '씹', '노래[하했한]', '재촉', '거들', '끼어[들든]',
  '나타[나났난]', '살[피폈핀]', '조준', '장전', '확인[하했한]', '부축', '건너', '오르', '올랐', '내려[오왔온갔가간놓]', '향했', '이동[하했한]', '긁', '닦', '챙[기겼긴]', '짚', '떨[며었]', '뛰어', '올려다', '내려다', '넣[었고으]', '터뜨[리렸린]', '터트[리렸린]', '박차', '앞장', '후려', '가로막', '감싸', '밟', '비틀', '몸을 ?[일돌숙낮]', '팔을 ?[뻗벌들]', '손을 ?[뻗들흔내]', '뻗', '흔들',
];
const ACTION = new RegExp(`^(?:${STEMS.join('|')})`, 'u');
const MOVING = /(?:^|\s)(?:걷|걸어|걸었|걸음|달리|달려|달렸|달린|뛰|움직|이동|나[서섰선아]|들어[가서섰선간갔]|앉|숨[어었]|싸[우웠운]|향[하한했]|빠져나|도망|내려[가간갔]|올라[가간갔]|돌아[가간갔]|건너|웃|이야기를|대화|기다|경계|지[키켰킨])[가-힣]*/u;
const LIVING_BODY = /(?:^|\s)(?:떨[리린렸]|움직|흔들|깜빡|향[하한했]|커[지진졌]|느려|꿈틀|흘러내|맺[히힌혔]|일그러|올라[가간갔]|가늘어|벌어[지진졌]|빨라|거칠어|거칠게|낮아|낮게|갈라|높아|끼어|날아|들려|들[리린렸]|멈[추춘췄칫]|다가|닿|따라|머[문물]|울[리린렸려]|흘러나[오온왔]|거칠|미끄러|후려|뻗|붙[잡든들]|풀[리린렸]|밝아|환해|붉어|빛[나난났])/u;
const REVEALED = /(?:나타난|들어온|들어선|나온|다가온|달려온|걸어온|뛰어든|막아선|가로막은|붙잡은|부른|외친|서 있는|서 있던|기다리는|기다리던|기다리고 있던) (?:것은|건|이는|사람은)\s*$/u;
const CONNECTED = /(?:고|고는|고서|며|면서|자|자마자|더니|다가|지만|는데|서)$/u;
const SCENE_NOUN = /^(?:모습|소리|순간|동안|사이|중|것|게|걸|바람|쪽|발소리|기척)/u;
const RELATIVE_VERB = /[은긴린친킨핀힌민낸낀준쥔둔온간진난한운센갠댄랜뗀룬른춘쏜빤딘쉰편]$/u;
const NOUN_LIKE_RELATIVE = /^(?:시간|순간|공간|인간|중간|약간|구간|야간|주간|사진|기온|체온|조난|재난|비난|가난|최근|지금은)$/u;
const DESCRIBING = /^(?:굳은|젖은|낮은|작은|붉은|검은|긴|큰|먼|찬|지친|마른|묻은|다친|녹슨|낡은|빈|깊은|짧은|높은|많은|얇은|좁은|넓은|굵은|밝은|맑은|옅은|짙은|거친|느린|빠른|멍든|잠긴|쉰|성난|놀란|겁먹은|웃음 띤|띤|같은|다른|모든|어떤|이런|그런|저런|아린|시린|여린|흐린|헝클어진|부러진|찢어진|해진|갈라진|부은|곪은|부르튼|얼어붙은|숨은|웅크린|한|두른|걸친|든|쥔|맨|멘|문|선|앉은|기댄|[가-힣]*(?<![배구주피세지])운|[가-힣]*(?<!완성|말|부탁|발견|준비|선물|설치|제작|수리|표시|기록|저장|사용|약속|당|못|안내|설명)한|[가-힣]+스런|[가-힣]+로운)$/u;
const TOLD_ABOUT = /[다라]는\s/u;
const CONFESSED = /[다라]고\s*(?:했|한|말했|말한|털어|고백|증언)[가-힣]*다[.!?]*$/u;
const RELATIVE_AFTERWARD = /^(?:뒤|후|이후|지|다음|직후|자리)/u;
const CLAUSE_BREAK = /(?:자|고|며|면서|는데|지만|서|때|더니|다가|면|순간|뒤|후|,)\s*,?\s*(?:[가-힣]+\s+){0,2}$/u;
const ADVERBS_LIKE_SUBJECTS = /(?:없이|같이|깊이|높이|굳이|일일이|많이|가까이|겹이|곧이|사이|아이|듯이|채이|[어아려러]가|나가|다가|간간이|번번이|헛되이|똑같이)$/u;
const STANDING = /(?:서|앉아|기대|기대어|기대앉아|모여|숨어|나와|와) 있(?!던|을|었던)|(?:곁|옆|앞|뒤|여기|저기|거기)에 있(?:다|었다)/u;

const SPOKEN_PRESENCE = /[가-힣]고 있(?:어|네|잖아|는데|다|지|습니다|군|나 봐)|(?:^|\s)(?:온다|오네|오잖아|오고|왔어|왔네|왔다|와 있|서 있|기다려|기다린다|기다리|앉아 있|간다|가고)|(?:곁|옆|앞|뒤|여기|저기|거기)에 있(?:어|네|다|잖아|습니다)/u;
const SPOKEN_TOGETHER = /^\s*(?:(?:같이|함께)\s*)?(?:가자|가야|움직이자|있을게|있자|도망치자|나가자|갈게|갈 거야|데려가|지키자|상의하|찾아보자)/u;
const SPOKEN_CALL = /^(?:이?야|아)?\s*[,!…]+\s*(?:너도 |빨리 |어서 |이리 |저쪽으로 |뒤로 )?(?:이쪽으로 와|이리 와|따라와|조심해|엄호해|숙여|피해|물러서|뒤를 맡아|뒤를 부탁|들어가|망 좀 봐)/u;

function finalConsonant(character: string | undefined): number | undefined {
  const code = character?.charCodeAt(0) ?? 0;
  return code >= HANGUL_FIRST && code <= HANGUL_LAST ? (code - HANGUL_FIRST) % 28 : undefined;
}

function escaped(name: string): string {
  return name.trim().replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/\s+/gu, '\\s*');
}

function formsOf(character: PresentationCharacter): string[] {
  const known = [character.name, ...(character.aliases ?? [])].map(name => name.trim());
  const parts = character.aliases?.length ? [] : character.name.trim().split(/\s+/u).filter(part => !/^선생님?$/u.test(part));
  return [...new Set([...known, ...parts])].filter(form => form && !EVERYDAY_WORDS.has(form));
}

function nameIndex(people: readonly NamedPerson[]) {
  const owners = new Map<string, NamedPerson[]>();
  for (const person of people) {
    for (const form of formsOf(person.character)) {
      const key = form.replace(/\s+/gu, '').toLowerCase();
      owners.set(key, [...new Set([...(owners.get(key) ?? []), person])]);
    }
  }
  const forms = [...new Set(people.flatMap(person => formsOf(person.character)))].sort((left, right) => nameLength(right) - nameLength(left));
  const names = forms.map(escaped).join('|');
  return {
    names,
    pattern: new RegExp(`(?<![${WORD}])(${names})(${HONORIFIC})`, 'giu'),
    person: new RegExp(`(?<![${WORD}])(?:${names}|${PERSON_WORD})${HONORIFIC}(?:이?가|은|는|이)(?![${WORD}])`, 'giu'),
    watched(form: string): PresentationCharacter | undefined {
      const found = owners.get(form.replace(/\s+/gu, '').toLowerCase()) ?? [];
      return found.length && found.every(person => person.watched) ? found[0]!.character : undefined;
    },
  };
}

function subjectParticle(carrier: string): string {
  return finalConsonant(carrier.at(-1)) ? '(?:(이가|이|께서|만이)|(은|이는|도|이도|께서는|만은|까지도|마저))' : '(?:(가|께서|만이)|(는|도|께서는|만은|까지도|마저))';
}

function mentionsIn(sentence: string, index: NameIndex): Mention[] {
  return [...sentence.matchAll(index.pattern)].flatMap((match): Mention[] => {
    const character = index.watched(match[1]!);
    if (!character) return [];
    const start = match.index;
    const rest = sentence.slice(start + match[0].length);
    const own = new RegExp(`^${subjectParticle(match[0])}(?![${WORD}])`, 'u').exec(rest);
    if (own) return [{ character, start, role: own[1] ? 'subject' : 'topic', after: rest.slice(own[0].length) }];
    const others = `(?:${index.names}|${PERSON_WORD})${HONORIFIC}`;
    const joined = new RegExp(`^(?:${COMPANION}|,|\\s?·)\\s*(?:${others}(?:${COMPANION}|,|\\s?·)\\s*)*${others}(?:(이가|가|이)|(은|는|도))(?![${WORD}])`, 'iu').exec(rest);
    if (joined) return [{ character, start, role: joined[1] ? 'subject' : 'topic', after: rest.slice(joined[0].length) }];
    const together = new RegExp(`^(?:${COMPANION}\\s+(?:함께|같이|나란히|마주)|[을를] 따라|의 뒤를 따라)(?![${WORD}])`, 'u').exec(rest);
    if (together) return [{ character, start, role: 'companion', after: rest.slice(together[0].length) }];
    if (isRevealedActor(sentence.slice(0, start), rest)) return [{ character, start, role: 'revealed', after: '' }];
    const body = new RegExp(`^의\\s+(?:[가-힣]+\\s+)?(?:${BODY})(?:이|가|은|는|도)(?![${WORD}])`, 'u').exec(rest);
    return body ? [{ character, start, role: 'body', after: rest.slice(body[0].length) }] : [];
  });
}

function ownClause(text: string, index: NameIndex): string {
  const nextPerson = new RegExp(index.person.source, 'iu').exec(text)?.index ?? text.length;
  const nature = new RegExp(`(?<![${WORD}])(?:${NATURE})(?:은|는)(?![${WORD}])`, 'u').exec(text)?.index ?? text.length;
  let end = Math.min(nextPerson, nature);
  for (const found of text.matchAll(/[가-힣]{2,}(?:이|가)(?=[\s,])/gu)) {
    if (found.index >= end) break;
    if (ADVERBS_LIKE_SUBJECTS.test(found[0]) || new RegExp(`^(?:${BODY})(?:이|가)$`, 'u').test(found[0])) continue;
    end = found.index;
  }
  return text.slice(0, end);
}

function wordsOf(text: string): string[] {
  return text.split(/[\s,—–-]+/u).map(word => word.replace(/[^가-힣]/gu, '')).filter(Boolean);
}

function isFinished(word: string, final: number): boolean {
  return word.endsWith('다') && finalConsonant(word.at(-2)) === final;
}

function actsNow(clause: string, wholeSentence: string, nearBody: boolean): boolean {
  const words = wordsOf(clause);
  const pastOnly = HABIT_OR_PAST.test(wholeSentence);
  if (STANDING.test(clause) && !nearBody) return true;
  return words.some((word, at) => {
    const next = words[at + 1] ?? '';
    if (NEGATED.test(word) || /^(?:않|못)/u.test(next) || EXEMPT.test(word)) return false;
    if (/[가-힣]는$/u.test(word) && !/^있는$/u.test(word) && /^(?:동안|사이|소리|모습)/u.test(next)) return true;
    if (word.endsWith('고') && /^있(?!던|었던)/u.test(next)) return !HELD_STATE.test(word) && !(pastOnly && /^있었/u.test(next));
    if (isFinished(word, FINAL_N)) return !/^(?:아니다|한다면)$/u.test(word);
    if (!ACTION.test(word)) return false;
    if (/^(?:버[렸린]|왔|갔|댔|냈|놓았|보였)/u.test(next) && isFinished(next, FINAL_SS)) return !pastOnly;
    if (isFinished(word, FINAL_SS)) return !pastOnly;
    if (word.endsWith('는') && SCENE_NOUN.test(next)) return true;
    return CONNECTED.test(word) && !HELD_STATE.test(word) && !pastOnly;
  });
}

function describesPastThing(clause: string, isEmbedded: boolean): boolean {
  const words = wordsOf(clause);
  const stop = words.findIndex(word => word.endsWith('다') || CONNECTED.test(word) && ACTION.test(word));
  return words.slice(0, stop < 0 ? words.length : stop + 1).some((word, at) => {
    const next = words[at + 1] ?? '';
    if (word.endsWith('던') || LEFT_BEHIND.test(word)) return true;
    if (word.endsWith('는') || finalConsonant(word.at(-1)) !== FINAL_N) return false;
    return RELATIVE_AFTERWARD.test(next) || (!/^(?:채|듯|$)/u.test(next) && RELATIVE_VERB.test(word) && !NOUN_LIKE_RELATIVE.test(word) && !DESCRIBING.test(word)) || isEmbedded && ACTION.test(word);
  });
}

function withoutOtherBodies(sentence: string, index: NameIndex): string {
  return sentence
    .replace(new RegExp(`(?:죽은|숨진|쓰러진)\\s+(?=(?:${index.names})(?:을|를|의|에게)(?![${WORD}]))`, 'giu'), '')
    .replace(new RegExp(`(?:(?:${index.names}|누군가|학생|동료)의\\s+)?(?:시신|시체|주검|유품|무덤)(?:들)?(?:을|를|\\s?(?:곁|옆|앞|위|쪽)[가-힣]*)`, 'giu'), '');
}

function isRevealedActor(before: string, after: string): boolean {
  return REVEALED.test(before) && /^(?:이?었다|였다|이다|다)(?![가-힣])/u.test(after);
}

function narratedAction(sentence: Sentence, mention: Mention, index: NameIndex): boolean {
  const { text, framed, nearBody } = sentence;
  if (framed || PLUPERFECT.test(text)) return false;
  const isActor = mention.role === 'subject' || mention.role === 'topic';
  if (DEATH.test(isActor ? withoutOtherBodies(text, index) : text)) return false;
  if (mention.role === 'revealed') return true;
  if (mention.role === 'companion') {
    return MOVING.test(mention.after) && !HYPOTHETICAL.test(mention.after) && !NEGATED.test(mention.after) && !/던(?:\s|$)|[았었했갔왔]던/u.test(mention.after)
      && !HABIT_OR_PAST.test(text);
  }
  const clause = ownClause(mention.after, index);
  const judged = mention.role === 'topic' ? mention.after : clause;
  if (HYPOTHETICAL.test(clause) || HEARSAY.test(judged)) return false;
  if (mention.role === 'body') return LIVING_BODY.test(clause) && !/지(?:도|는|조차)?\s?(?:않|못)|던(?:\s|$)/u.test(clause);
  if (!/(?:잠든|자는|죽은|모르는) 척/u.test(clause) && DEPARTED.test(wordsOf(clause).find(word => !/^(?:이미|이제|벌써|여전히|곁에|여기|거기|그곳에|바닥에|차갑게|조용히)$/u.test(word)) ?? '')) return false;
  if (mention.role === 'subject') {
    const before = text.slice(0, mention.start);
    const outer = [...before.matchAll(index.person)].at(-1);
    const isEmbedded = outer !== undefined && !CLAUSE_BREAK.test(before.slice(outer.index + outer[0].length));
    if (describesPastThing(clause, isEmbedded) || TOLD_ABOUT.test(clause) || CONFESSED.test(mention.after) || REPORTED.test(mention.after) && isEmbedded) return false;
  }
  return actsNow(clause, text, nearBody);
}

function spokenPresence(sentence: Sentence, index: NameIndex): PresentationCharacter | undefined {
  const { text, framed } = sentence;
  if (framed || DEATH.test(text) || PLUPERFECT.test(text) || HYPOTHETICAL.test(text) || HABIT_OR_PAST.test(text)) return undefined;
  const present = mentionsIn(text, index).find(({ role, after }) => {
    if (role === 'body') return false;
    const clause = role === 'companion' ? after : ownClause(after, index);
    if (NEGATED.test(clause.trim()) || /지 않|지 못/u.test(clause) || REPORTED.test(clause) || HEARSAY.test(clause) || /\?\s*$/u.test(text)) return false;
    if (role === 'subject' && describesPastThing(clause, false)) return false;
    return role === 'companion' ? SPOKEN_TOGETHER.test(clause) : SPOKEN_PRESENCE.test(clause) || SPOKEN_TOGETHER.test(clause);
  });
  if (present) return present.character;
  return [...text.matchAll(index.pattern)].flatMap(match => {
    const character = index.watched(match[1]!);
    const rest = text.slice(match.index + match[0].length);
    const invited = new RegExp(`^${COMPANION}(?=\\s)`, 'u').exec(rest);
    const isAddressed = SPOKEN_CALL.test(rest) || (invited && SPOKEN_TOGETHER.test(rest.slice(invited[0].length)));
    return character && isAddressed ? [character] : [];
  })[0];
}

function sentencesOf(display: string, hidesQuotes: boolean): Sentence[] {
  const readable = hidesQuotes ? display.replace(QUOTED, quoted => ' '.repeat(quoted.length)) : display;
  let paragraphStart = 0;
  return readable.split('\n').flatMap(paragraph => {
    const start = paragraphStart;
    paragraphStart += paragraph.length + 1;
    const found = [...paragraph.matchAll(SENTENCE)].filter(match => match[0].trim());
    const frames = found.map(match => FRAME.test(match[0]));
    return found.map((match, at): Sentence => ({
      text: match[0].trim(),
      original: display.slice(start + match.index, start + match.index + match[0].length).trim(),
      framed: frames.slice(0, at + 2).some(Boolean),
      nearBody: DEATH.test(paragraph) || LIFELESS.test(paragraph),
    }));
  });
}

function shortened(sentence: string): string {
  const letters = Array.from(sentence.replace(/\s+/gu, ' '));
  return letters.length <= MAX_QUOTED_SENTENCE ? letters.join('') : `${letters.slice(0, MAX_QUOTED_SENTENCE - 1).join('')}…`;
}

export function deadActionFinder(people: readonly NamedPerson[]): (segment: Pick<ActorSegment, 'kind' | 'display'>) => DeadAction[] {
  if (!people.some(person => person.watched)) return () => [];
  const index = nameIndex(people);
  return ({ kind, display }) => sentencesOf(display, kind === 'narration').flatMap((sentence): DeadAction[] => {
    const actors = kind === 'speech'
      ? [spokenPresence(sentence, index)]
      : mentionsIn(sentence.text, index).map(mention => narratedAction(sentence, mention, index) ? mention.character : undefined);
    return [...new Set(actors)].flatMap(character => character ? [{ character, sentence: shortened(sentence.original) }] : []);
  });
}
