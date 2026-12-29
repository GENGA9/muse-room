// @ts-nocheck
import type { AnswerWord } from "./judge";
import { NEW_MY_WORDS } from "./new-words";
import type { NewWord, OldHint, WordLevel } from "./word-hints";

export { HINT_NAMES, type WordHint, type WordLevel } from "./word-hints";
export type WordKind = "thing" | "scene" | "tale";

export interface MyWord extends AnswerWord {
  kind: WordKind;
  hint: OldHint;
  level: WordLevel;
}

export type OfferedWord = MyWord | NewWord;

export interface WordPool {
  phrases: readonly MyWord[];
  words: readonly NewWord[];
  kindOf(word: string): WordKind | null;
}

export const LEVEL_NAMES: Readonly<Record<WordLevel, string>> = { easy: "쉬움", normal: "보통", hard: "어려움" };

export const MY_WORDS: readonly MyWord[] = [
  { word: "춤추는 달팽이", kind: "thing", hint: "thing", level: "normal", accept: ["댄스하는 달팽이"], keys: [["달팽이", "달펭이"], ["춤", "춤추", "춤춘", "춤춰", "춤을", "댄스", "댄싱", "발레"]] },
  { word: "하품하는 시계", kind: "thing", hint: "thing", level: "normal", accept: ["졸린 시계"], keys: [["시계", "자명종"], ["하품", "졸린", "졸려", "졸고", "조는", "피곤", "졸았"]] },
  { word: "콧물 흘리는 눈사람", kind: "thing", hint: "thing", level: "easy", accept: ["감기 걸린 눈사람"], keys: [["눈사람", "스노우맨", "스노맨"], ["콧물", "코흘리", "코를흘", "코풀", "감기", "재채기"]] },
  { word: "썰매 타는 오리", kind: "thing", hint: "thing", level: "normal", accept: ["눈썰매 타는 오리"], keys: [["오리"], ["썰매"]] },
  { word: "우는 피자", kind: "thing", hint: "thing", level: "easy", accept: ["눈물 흘리는 피자"], keys: [["피자"], ["우는", "울고", "운다", "울어", "울보", "눈물", "슬픈", "슬퍼", "울었"]] },
  { word: "잠자는 별", kind: "thing", hint: "thing", level: "easy", accept: ["자는 별"], keys: [["별", "별님"], ["잠", "잠자", "잠든", "자는", "자고", "잔다", "졸고", "조는", "졸린", "잤다", "졸았"]] },
  { word: "농구하는 개구리", kind: "thing", hint: "thing", level: "normal", accept: ["덩크슛하는 개구리"], keys: [["개구리"], ["농구", "덩크"]] },
  { word: "튜브 탄 고양이", kind: "thing", hint: "thing", level: "normal", accept: ["물놀이하는 고양이"], keys: [["고양이", "냥이", "야옹이"], ["튜브", "수영", "헤엄", "물놀이"]] },
  { word: "서핑하는 돼지", kind: "thing", hint: "thing", level: "normal", accept: ["파도 타는 돼지"], keys: [["돼지"], ["서핑", "서프", "파도타", "파도를타"]] },
  { word: "선글라스 낀 바나나", kind: "thing", hint: "thing", level: "easy", accept: ["선글라스 쓴 바나나"], keys: [["바나나"], ["선글라스", "썬글라스", "안경"]] },
  { word: "빗자루 탄 펭귄", kind: "thing", hint: "thing", level: "normal", accept: ["빗자루 타고 나는 펭귄"], keys: [["펭귄", "팽귄", "펭긴"], ["빗자루"]] },
  { word: "축구하는 선인장", kind: "thing", hint: "thing", level: "normal", accept: ["공 차는 선인장"], keys: [["선인장"], ["축구", "공차", "공을차"]] },
  { word: "방귀 뀌는 공룡", kind: "thing", hint: "thing", level: "normal", accept: ["방구 뀌는 공룡"], keys: [["공룡", "티라노"], ["방귀", "방구"]] },
  { word: "불 뿜는 주전자", kind: "thing", hint: "thing", level: "normal", accept: ["불을 뿜는 주전자"], keys: [["주전자"], ["불뿜", "불을뿜", "불나오", "불이나", "불을토", "화염"]] },
  { word: "노래하는 냉장고", kind: "thing", hint: "thing", level: "normal", accept: ["노래 부르는 냉장고"], keys: [["냉장고"], ["노래", "마이크", "가수"]] },
  { word: "권투하는 당근", kind: "thing", hint: "thing", level: "normal", accept: ["복싱하는 당근"], keys: [["당근", "홍당무"], ["권투", "복싱", "글러브"]] },
  { word: "미끄럼틀 타는 달걀", kind: "thing", hint: "thing", level: "easy", accept: ["미끄럼틀 타는 계란"], keys: [["달걀", "계란"], ["미끄럼"]] },
  { word: "외줄 타는 코끼리", kind: "thing", hint: "thing", level: "hard", accept: ["줄타기하는 코끼리"], keys: [["코끼리"], ["외줄", "줄타", "줄을타", "줄위", "곡예", "서커스"]] },
  { word: "풍선 부는 악어", kind: "thing", hint: "thing", level: "normal", accept: ["풍선 불고 있는 악어"], keys: [["악어"], ["풍선"]] },
  { word: "우산 쓴 물고기", kind: "thing", hint: "thing", level: "easy", accept: ["우산 든 물고기"], keys: [["물고기", "생선", "붕어", "열대어", "잉어"], ["우산", "양산", "파라솔"]] },
  { word: "하이힐 신은 닭", kind: "thing", hint: "thing", level: "normal", accept: ["구두 신은 닭"], keys: [["닭", "암탉", "수탉", "병아리"], ["하이힐", "구두"]] },
  { word: "피아노 치는 문어", kind: "thing", hint: "thing", level: "hard", accept: ["피아노 연주하는 문어"], keys: [["문어", "낙지", "쭈꾸미", "주꾸미"], ["피아노", "건반"]] },
  { word: "목도리 두른 기린", kind: "thing", hint: "thing", level: "easy", accept: ["목도리 한 기린"], keys: [["기린"], ["목도리", "머플러", "스카프"]] },
  { word: "부채질하는 해", kind: "thing", hint: "thing", level: "easy", accept: ["부채질하는 태양"], keys: [["해", "해님", "햇님", "태양"], ["부채"]] },
  { word: "셀카 찍는 오징어", kind: "thing", hint: "thing", level: "normal", accept: ["사진 찍는 오징어"], keys: [["오징어", "꼴뚜기"], ["셀카", "셀피", "사진찍", "사진을찍"]] },
  { word: "머리 감는 사자", kind: "thing", hint: "thing", level: "hard", accept: ["샴푸하는 사자"], keys: [["사자"], ["머리감", "머리를감", "샴푸"]] },
  { word: "커피 마시는 로봇", kind: "thing", hint: "thing", level: "normal", accept: ["커피 든 로봇"], keys: [["로봇", "로보트"], ["커피", "차마시", "차를마"]] },
  { word: "뜨개질하는 거미", kind: "thing", hint: "thing", level: "hard", accept: ["뜨개질 거미"], keys: [["거미"], ["뜨개", "뜨게", "털실"]] },
  { word: "요리하는 꽃게", kind: "thing", hint: "thing", level: "normal", accept: ["꽃게 요리사"], keys: [["꽃게", "게", "대게"], ["요리", "프라이팬", "후라이팬", "셰프", "주방장"]] },

  { word: "라면 먹다 혀 데기", kind: "scene", hint: "scene", level: "hard", accept: ["라면 먹다 입 데기"], keys: [["라면"], ["데기", "데다", "데인", "데임", "데었", "데였", "덴", "뎄다", "화상"]] },
  { word: "고양이 목욕시키기", kind: "scene", hint: "action", level: "normal", accept: ["고양이 씻기기"], keys: [["고양이", "냥이", "야옹이"], ["목욕", "씻기", "씻겨", "샤워", "씻겼"]] },
  { word: "개똥 밟기", kind: "scene", hint: "scene", level: "easy", accept: ["똥 밟기"], keys: [["개똥", "똥"], ["밟기", "밟은", "밟고", "밟아", "밟았", "밟는", "밟다"]] },
  { word: "치과에서 이 뽑기", kind: "scene", hint: "scene", level: "normal", accept: ["이 뽑기"], keys: [["치과", "이빨", "이뽑", "이를뽑", "치아", "사랑니", "충치"], ["뽑기", "뽑는", "뽑아", "뽑고", "뽑았", "뽑다", "발치"]] },
  { word: "지하철에서 졸기", kind: "scene", hint: "scene", level: "normal", accept: ["전철에서 졸기"], keys: [["지하철", "전철"], ["졸기", "졸다", "졸고", "졸았", "조는", "잠", "잠자", "잠든", "자는", "자기", "자고", "잤다"]] },
  { word: "모기 잡기", kind: "scene", hint: "action", level: "normal", accept: ["손뼉으로 모기 잡기"], keys: [["모기"], ["잡기", "잡는", "잡아", "잡고", "잡으", "잡다", "때려", "때리", "잡았", "때렸"]] },
  { word: "변기에 휴대폰 빠뜨리기", kind: "scene", hint: "scene", level: "normal", accept: ["변기에 빠진 휴대폰"], keys: [["휴대폰", "핸드폰", "스마트폰", "전화기", "폰"], ["변기", "화장실"], ["빠뜨", "빠트", "빠진", "빠졌", "빠지", "떨어", "퐁당"]] },
  { word: "풍선 터져서 놀라기", kind: "scene", hint: "scene", level: "normal", accept: ["풍선 터뜨리기"], keys: [["풍선"], ["터지", "터져", "터진", "터졌", "터뜨", "터트"]] },
  { word: "고기 태우기", kind: "scene", hint: "scene", level: "normal", accept: ["고기 굽다 태우기"], keys: [["고기", "삼겹살", "스테이크", "갈비"], ["태우", "태운", "태웠", "탄", "탔다", "타버"]] },
  { word: "개 산책시키다 끌려가기", kind: "scene", hint: "scene", level: "hard", accept: ["개한테 끌려가기"], keys: [["개", "강아지", "멍멍이"], ["끌려", "끌고가", "끌리", "끌렸"]] },
  { word: "망치로 손가락 찧기", kind: "scene", hint: "scene", level: "normal", accept: ["망치질하다 손 다치기"], keys: [["망치", "못박", "못질"], ["손", "손가락", "손등"], ["찧기", "찧은", "찧는", "찧었", "찍기", "찍은", "찍힌", "찍었", "다치", "다친", "다침", "다쳤", "때리", "때린", "때려", "내려치", "내리치", "때렸"]] },
  { word: "전봇대에 부딪히기", kind: "scene", hint: "scene", level: "normal", accept: ["휴대폰 보다 전봇대에 부딪히기"], keys: [["전봇대", "전신주", "가로등", "기둥"], ["부딪", "부딫", "부딧", "박치기", "박기", "박은", "박는", "충돌"]] },
  { word: "지나가는 차에 물벼락 맞기", kind: "scene", hint: "scene", level: "hard", accept: ["물벼락 맞기"], keys: [["물벼락", "물튀", "물이튀", "물을튀", "물세례", "흙탕물", "물맞", "물을맞"], ["차", "자동차", "트럭", "버스"]] },
  { word: "인형 뽑기", kind: "scene", hint: "action", level: "normal", accept: ["인형 뽑기 기계"], keys: [["인형"], ["뽑기", "뽑는", "뽑고", "뽑아", "집게"]] },
  { word: "스케이트 타다 넘어지기", kind: "scene", hint: "scene", level: "normal", accept: ["스케이트 타다 엉덩방아 찧기"], keys: [["스케이트"], ["넘어", "미끄러", "엉덩방아", "자빠", "꽈당"]] },
  { word: "화장실에 휴지 없을 때", kind: "scene", hint: "scene", level: "normal", accept: ["휴지 떨어진 화장실"], keys: [["휴지", "화장지"], ["없는", "없다", "없어", "없음", "없을", "없기", "떨어", "다쓴"]] },
  { word: "껌 밟기", kind: "scene", hint: "scene", level: "easy", accept: ["신발에 껌 붙기"], keys: [["껌", "껌딱지"], ["밟기", "밟은", "밟고", "밟아", "밟았", "밟는", "밟다", "달라붙", "붙은", "붙었"]] },
  { word: "갈매기한테 과자 뺏기기", kind: "scene", hint: "scene", level: "normal", accept: ["갈매기가 과자 훔쳐 가기"], keys: [["갈매기", "비둘기"], ["뺏기", "뺏긴", "뺏겨", "뺏는", "뺏어", "빼앗", "훔치", "훔쳐", "훔친", "채가", "뺏겼", "뺏었", "훔쳤"]] },
  { word: "보물 상자 찾기", kind: "scene", hint: "action", level: "easy", accept: ["보물 상자"], keys: [["보물상자", "보물찾", "보물을찾", "보물발견", "보물을발견"]] },
  { word: "목말 타기", kind: "scene", hint: "action", level: "normal", accept: ["목말 태우기", "어깨에 태우기"], keys: [["목말", "무등", "무동"]] },
  { word: "파도에 모래성 무너지기", kind: "scene", hint: "scene", level: "normal", accept: ["무너지는 모래성"], keys: [["모래성"], ["무너", "부서", "파도", "쓸려"]] },
  { word: "매운 고추 먹기", kind: "scene", hint: "action", level: "easy", accept: ["고추 먹고 매워하기"], keys: [["고추"], ["매운", "매워", "먹기", "먹는", "먹고", "먹었"]] },
  { word: "치즈 늘어나는 피자 먹기", kind: "scene", hint: "action", level: "normal", accept: ["피자 먹기"], keys: [["피자"], ["치즈", "늘어", "먹기", "먹는", "먹고", "먹었"]] },
  { word: "콜라 흔들어 터뜨리기", kind: "scene", hint: "action", level: "normal", accept: ["콜라 터지기"], keys: [["콜라", "사이다", "탄산음료"], ["흔들", "터지", "터져", "터진", "터졌", "터뜨", "터트", "뿜는", "뿜기", "폭발", "넘치", "넘쳤"]] },
  { word: "거미 보고 도망가기", kind: "scene", hint: "scene", level: "normal", accept: ["거미 보고 놀라기"], keys: [["거미"], ["도망", "놀라", "놀란", "무서", "비명", "놀랐"]] },
  { word: "수박씨 뱉기", kind: "scene", hint: "action", level: "normal", accept: ["수박 먹고 씨 뱉기"], keys: [["수박"], ["뱉기", "뱉는", "뱉어", "뱉고", "뱉다", "뱉었"]] },
  { word: "아기 기저귀 갈기", kind: "scene", hint: "action", level: "normal", accept: ["기저귀 갈아 주기"], keys: [["기저귀"], ["갈기", "기저귀가는", "기저귀를가는", "갈아", "갈고", "바꾸", "채우", "갈았", "바꿨", "채웠"]] },
  { word: "모래찜질하기", kind: "scene", hint: "action", level: "easy", accept: ["모래찜질"], keys: [["모래찜질", "모래에파묻", "모래에묻", "모래속에묻"]] },
  { word: "물총 싸움하기", kind: "scene", hint: "action", level: "normal", accept: ["물총놀이"], keys: [["물총"], ["싸움", "싸우", "쏘기", "쏘는", "쏘고", "놀이", "놀기", "싸웠", "쐈다"]] },
  { word: "계단에서 구르기", kind: "scene", hint: "scene", level: "easy", accept: ["계단에서 넘어지기"], keys: [["계단"], ["구르", "굴러", "넘어", "떨어", "미끄러", "굴렀"]] },
  { word: "자전거 타다 넘어지기", kind: "scene", hint: "scene", level: "hard", accept: ["자전거에서 떨어지기"], keys: [["자전거"], ["넘어", "떨어", "자빠", "꽈당"]] },

  { word: "아기 돼지 삼형제", kind: "tale", hint: "fairytale", level: "normal", accept: ["돼지 삼형제"], keys: [["돼지"], ["삼형제", "3형제", "세마리", "늑대"]] },
  { word: "원숭이도 나무에서 떨어진다", kind: "tale", hint: "proverb", level: "normal", accept: ["나무에서 떨어지는 원숭이"], keys: [["원숭이"], ["떨어"]] },
  { word: "소 귀에 경 읽기", kind: "tale", hint: "proverb", level: "normal", accept: ["쇠귀에 경 읽기"], keys: [["소", "소귀", "쇠귀", "황소"], ["경읽", "경을", "읽기", "읽는", "읽어", "읽고", "불경", "읽었"]] },
  { word: "까마귀 날자 배 떨어진다", kind: "tale", hint: "proverb", level: "normal", accept: ["까마귀 날자 배 떨어지기"], keys: [["까마귀", "까치"], ["떨어"]] },
  { word: "닭 쫓던 개 지붕 쳐다본다", kind: "tale", hint: "proverb", level: "hard", accept: ["닭 쫓던 개 지붕 쳐다보기"], keys: [["닭", "수탉", "암탉"], ["개", "강아지", "멍멍이"], ["지붕", "쫓던", "쫓는"]] },
  { word: "고양이한테 생선 맡기기", kind: "tale", hint: "proverb", level: "normal", accept: ["고양이 앞에 생선"], keys: [["고양이", "냥이", "야옹이"], ["생선", "물고기"], ["맡기", "맡긴", "맡겨", "지키", "맡겼", "지켰"]] },
  { word: "수박 겉 핥기", kind: "tale", hint: "proverb", level: "easy", accept: ["수박 껍질 핥기"], keys: [["수박"], ["핥기", "핥는", "핥아", "핥고", "핥다", "햝기", "햝는", "핥았"]] },
  { word: "돌다리도 두들겨 보고 건너라", kind: "tale", hint: "proverb", level: "normal", accept: ["돌다리 두들겨 보기"], keys: [["돌다리"], ["두들", "두드"]] },
  { word: "사공이 많으면 배가 산으로 간다", kind: "tale", hint: "proverb", level: "normal", accept: ["산으로 간 배"], keys: [["배", "사공", "보트"], ["산", "산으로", "산위", "산에", "산꼭대기"]] },
  { word: "그림의 떡", kind: "tale", hint: "proverb", level: "easy", accept: ["그림 속의 떡"], keys: [["그림"], ["떡"]] },
  { word: "뛰는 놈 위에 나는 놈 있다", kind: "tale", hint: "proverb", level: "normal", accept: ["뛰는 놈 위에 나는 놈"], keys: [["뛰는", "달리는"], ["나는", "날아", "날았"]] },
  { word: "누워서 침 뱉기", kind: "tale", hint: "proverb", level: "easy", accept: ["누워서 침 뱉는다"], keys: [["침", "침뱉"], ["누워", "누운", "누웠"]] },
  { word: "하룻강아지 범 무서운 줄 모른다", kind: "tale", hint: "proverb", level: "hard", accept: ["강아지와 호랑이"], keys: [["강아지", "개"], ["범", "호랑이"]] },
  { word: "호랑이와 곶감", kind: "tale", hint: "fairytale", level: "normal", accept: ["곶감과 호랑이"], keys: [["호랑이", "범"], ["곶감", "꽂감", "곳감"]] },
  { word: "흥부와 놀부", kind: "tale", hint: "fairytale", level: "normal", accept: ["흥부전", "박 타는 흥부"], keys: [["흥부", "놀부"]] },
  { word: "금도끼 은도끼", kind: "tale", hint: "fairytale", level: "normal", accept: ["산신령과 나무꾼"], keys: [["금도끼", "은도끼"]] },
  { word: "헨젤과 그레텔", kind: "tale", hint: "fairytale", level: "normal", accept: ["과자로 만든 집", "과자집"], keys: [["헨젤", "핸젤", "그레텔", "과자집"]] },
  { word: "빨간 모자", kind: "tale", hint: "fairytale", level: "easy", accept: ["빨간 모자와 늑대"], keys: [["빨간모자", "빨강모자", "빨간망토"]] },
  { word: "잠자는 숲속의 공주", kind: "tale", hint: "fairytale", level: "normal", accept: ["잠자는 공주"], keys: [["공주"], ["잠", "잠자", "잠든", "자는", "자고", "잤다"]] },
  { word: "성냥팔이 소녀", kind: "tale", hint: "fairytale", level: "normal", accept: ["성냥 파는 소녀"], keys: [["성냥"], ["팔이", "파는", "소녀", "아이"]] },
  { word: "미운 오리 새끼", kind: "tale", hint: "fairytale", level: "easy", accept: ["미운 아기 오리"], keys: [["오리"], ["미운", "못생긴", "백조"]] },
  { word: "여우와 두루미", kind: "tale", hint: "fairytale", level: "normal", accept: ["두루미와 여우"], keys: [["여우"], ["두루미", "황새", "학"]] },
  { word: "장화 신은 고양이", kind: "tale", hint: "fairytale", level: "easy", accept: ["부츠 신은 고양이"], keys: [["고양이", "냥이", "야옹이"], ["장화", "부츠"]] },
  { word: "잭과 콩나무", kind: "tale", hint: "fairytale", level: "normal", accept: ["재크와 콩나무"], keys: [["콩나무", "콩줄기"], ["잭", "재크", "거인", "오르", "올라", "올랐"]] },
  { word: "혹부리 영감", kind: "tale", hint: "fairytale", level: "normal", accept: ["혹 달린 할아버지"], keys: [["혹부리"]] },
  { word: "알라딘과 요술 램프", kind: "tale", hint: "fairytale", level: "normal", accept: ["요술 램프"], keys: [["알라딘", "요술램프", "마법램프", "램프요정"]] },
  { word: "개천에서 용 난다", kind: "tale", hint: "proverb", level: "normal", accept: ["개천에서 용 나기"], keys: [["용", "드래곤"], ["개천", "개울", "시냇물", "냇가", "강"]] },
];

export const PREVIOUS_MY_WORDS: readonly MyWord[] = [
  { word: "노래방에서 노래하기", kind: "scene", hint: "scene", level: "normal", accept: ["노래방", "노래방 가기", "노래 부르기"], keys: [["노래방"], ["노래하", "노래부", "노래를", "부르", "열창", "불렀"]] },
  { word: "불꽃놀이 보기", kind: "scene", hint: "scene", level: "easy", accept: ["불꽃놀이"], keys: [["불꽃놀이", "불꽃축제", "폭죽"]] },
  { word: "세배하기", kind: "scene", hint: "action", level: "normal", accept: ["세배", "절하기"], keys: [["세배", "새배", "큰절"]] },
  { word: "트램펄린 뛰기", kind: "scene", hint: "action", level: "easy", accept: ["트램펄린"], keys: [["트램펄린", "트램폴린", "트렘펄린", "방방", "퐁퐁"]] },
  { word: "제기차기", kind: "scene", hint: "action", level: "normal", accept: ["제기 차는 사람"], keys: [["제기차", "제기를차"]] },
  { word: "연날리기", kind: "scene", hint: "action", level: "easy", accept: ["연 날리는 사람"], keys: [["연날리", "연을날", "연날려"]] },
];

export const previousMyKind = (word: string): WordKind | null =>
  MY_WORDS.find((entry) => entry.word === word)?.kind ?? PREVIOUS_MY_WORDS.find((entry) => entry.word === word)?.kind ?? null;

const KIND_COUNTS: Readonly<Record<WordKind, number>> = { thing: 3, scene: 4, tale: 3 };

const kindList = (counts: Readonly<Record<WordKind, number>>): WordKind[] =>
  (["thing", "scene", "tale"] as const).flatMap((kind) => Array<WordKind>(counts[kind]).fill(kind));

const MY_KIND_COUNTS: readonly Readonly<Record<WordKind, number>>[] = [
  { thing: 1, scene: 2, tale: 2 },
  { thing: 2, scene: 2, tale: 1 },
  { thing: 2, scene: 1, tale: 2 },
  { thing: 1, scene: 3, tale: 1 },
];

const pickFrom = <Item>(items: readonly Item[], random: () => number): Item => items[Math.floor(random() * items.length)]!;

function shuffled<Item>(items: readonly Item[], random: () => number): Item[] {
  const left = [...items];
  return items.map(() => left.splice(Math.floor(random() * left.length), 1)[0]!);
}

export function planKinds(random: () => number): WordKind[] {
  const mine = pickFrom(MY_KIND_COUNTS, random);
  const muse = { thing: KIND_COUNTS.thing - mine.thing, scene: KIND_COUNTS.scene - mine.scene, tale: KIND_COUNTS.tale - mine.tale };
  const museOrder = shuffled(kindList(muse), random);
  return shuffled(kindList(mine), random).flatMap((kind, index) => [kind, museOrder[index]!]);
}

export const KOREAN_WORDS: WordPool = { phrases: MY_WORDS, words: NEW_MY_WORDS, kindOf: previousMyKind };

export function offerWords(recent: readonly string[], random: () => number, kind?: WordKind, pool: WordPool = KOREAN_WORDS): [OfferedWord, OfferedWord] {
  const chosen = kind ?? pickFrom(kindList(KIND_COUNTS), random);
  const all = pool.phrases.filter((entry) => entry.kind === chosen);
  const freshPhrases = all.filter(({ word }) => !recent.includes(word));
  const phrase = pickFrom(freshPhrases.length > 0 ? freshPhrases : all, random);
  const freshWords = pool.words.filter(({ word }) => !recent.includes(word));
  const sameLevel = freshWords.filter(({ level }) => level === phrase.level);
  const words = [sameLevel, freshWords, pool.words].find((entries) => entries.length > 0)!;
  const word = pickFrom(words, random);
  return random() < 0.5 ? [phrase, word] : [word, phrase];
}
