import { makeEntry, validateWorld } from '../core/world';

export const rainyManor = validateWorld({
  id: 'rainy-manor',
  version: '21.0',
  name: '비 오는 저택의 하루',
  description: '비에 길이 끊긴 오래된 저택. 메이드 뮤즈와 함께 따뜻한 차를 마시거나 저택에 얽힌 작은 비밀을 찾아본다.',
  author: 'Muse',
  settings: { playerName: '손님', lorebookScanDepth: 3 },
  variableSets: [{ id: 'manor', name: '저택' }],
  variables: [
    { id: 'trust', name: '신뢰도', type: 'number', defaultValue: 20, min: 0, max: 100, setId: 'manor' },
    { id: 'period', name: '시간대', type: 'string', defaultValue: '오전', options: ['오전', '오후', '저녁'], aiAccess: 'read', setId: 'manor' },
    { id: 'clue', name: '저택의 비밀 단서', type: 'boolean', defaultValue: false, onceTrue: true, setId: 'manor' },
    { id: 'items', name: '가진 물건', type: 'json', defaultValue: [], setId: 'manor' },
  ],
  entries: [
    makeEntry('maid', '메이드 뮤즈', 'character',
      '뮤즈는 손님의 속도를 존중하는 저택의 메이드다. 차분한 존댓말과 구체적인 감각 묘사를 쓴다. 손님이 신뢰를 보이면 「그 이야기를 들려드려도 되겠군요」라고 조용히 말한다.'),
    makeEntry('house', '빗속의 저택', 'scenario',
      '빗물받이 소리, 따뜻한 찻잔, 양모 담요가 오늘의 무대다. 저택의 비밀은 누구의 위협도 아닌 지난 주인이 남긴 작은 약속이다.'),
    makeEntry('greenhouse', '온실의 종', 'lore',
      '온실에는 새가 드나드는 낮은 환기창과, 마지막 차를 준비할 때만 울리던 작은 종이 있다. 종의 줄에는 찻잎을 보관한 서랍의 열쇠가 걸려 있다.',
      { keywords: ['온실', '작은 종', '열쇠'], alwaysSend: false }),
    makeEntry('letter', '편지의 붉은 실', 'lore',
      '붉은 실이 묶인 편지는 빗소리를 무서워하던 아이에게 쓴 약속이다. 서로 다른 창에서 같은 비를 듣자는 내용이다.',
      { keywords: ['편지', '붉은 실', '약속'], alwaysSend: false }),
    makeEntry('tea-room', '응접실의 찻잔', 'greeting', '창가에 찻주전자 두 개가 놓여 있다. 메이드 뮤즈가 손님을 맞는다.'),
    makeEntry('rain-greenhouse', '온실 처마 아래', 'greeting', '빗방울이 온실의 유리 지붕을 두드린다. 뮤즈가 마른 수건을 내민다.',
      { position: 1, initialVariables: { period: '오후' } }),
  ],
  rules: [
    {
      id: 'afternoon-tea', name: '오후 종소리', trigger: { type: 'turn-count', atTurn: 3 },
      actions: [{ type: 'modify-variable', variableId: 'period', operation: 'set', value: '오후' }],
    },
    {
      id: 'dusk', name: '저녁 등불', trigger: { type: 'turn-count', atTurn: 7 },
      actions: [{ type: 'modify-variable', variableId: 'period', operation: 'set', value: '저녁' },
        { type: 'send-context', message: '복도에 등불이 켜졌다. 저택은 방문하던 손님을 위해 따뜻한 식사를 내온다.' }],
    },
  ],
}, {
  tags: ['일상', '저택', '잔잔한 이야기'],
  presentation: {
    locations: {
      items: [
        {
          id: 'manor-tearoom',
          name: '응접실',
          background: 'manor-tearoom',
          variants: {
            morning: 'manor-tearoom',
            afternoon: 'manor-tearoom-afternoon',
            evening: 'manor-tearoom-evening',
          },
        },
        {
          id: 'manor-greenhouse',
          name: '온실',
          background: 'manor-greenhouse',
          variants: {
            morning: 'manor-greenhouse-morning',
            afternoon: 'manor-greenhouse',
            evening: 'manor-greenhouse-evening',
          },
        },
        {
          id: 'manor-corridor',
          name: '복도',
          background: 'manor-corridor',
          variants: {
            morning: 'manor-corridor-morning',
            afternoon: 'manor-corridor-afternoon',
            evening: 'manor-corridor',
          },
        },
      ],
      timeVariable: 'period',
      timeMap: { 오전: 'morning', 오후: 'afternoon', 저녁: 'evening' },
      defaultLocation: 'manor-tearoom',
      openingLocations: { 'tea-room': 'manor-tearoom', 'rain-greenhouse': 'manor-greenhouse' },
    },
    characters: [
      {
        id: 'muse',
        name: '뮤즈',
        aliases: ['메이드 뮤즈'],
        portrait: 'muse-maid-normal',
        expressions: {
          normal: 'muse-maid-normal',
          smile: 'muse-maid-smile',
          laugh: 'muse-maid-laugh',
          angry: 'muse-maid-angry',
          sad: 'muse-maid-sad',
          surprised: 'muse-maid-surprised',
          shy: 'muse-maid-shy',
          nervous: 'muse-maid-nervous',
          relieved: 'muse-maid-relieved',
          tsun: 'muse-maid-tsun',
          wink: 'muse-maid-wink',
          sleep: 'muse-maid-sleep',
        },
        fallbackExpression: 'normal',
      },
    ],
    stats: {
      trust: { tier: 'primary', display: 'bar' },
      period: { tier: 'primary', display: 'badge' },
      clue: { tier: 'primary', display: 'badge', valueMap: { true: '발견', false: '미발견' } },
      items: { tier: 'detail', display: 'text', hideEmpty: true },
    },
  },
  openings: [
    {
      id: 'tea-room',
      segments: [
        { kind: 'narration', speaker: null, display: '빗소리가 멀어지는 응접실에서 찻잔 두 개가 김을 올린다.', expression: 'normal', motion: null, voice: null },
        { kind: 'speech', speaker: '뮤즈', display: '어서 오세요. 비가 그칠 때까지, 따뜻한 차 한 잔 어떠세요?', voice: 'ようこそ。雨がやむまで、温かいお茶はいかがですか？', expression: 'smile', motion: 'nod' },
      ],
      choices: ['차를 함께 마신다', '온실에서 들린 종소리를 묻는다'],
    },
    {
      id: 'rain-greenhouse',
      segments: [
        { kind: 'narration', speaker: null, display: '온실의 처마에서 떨어진 빗물이 자갈 사이에 작은 길을 낸다.', expression: 'normal', motion: null, voice: null },
        { kind: 'speech', speaker: '뮤즈', display: '수건을 받으세요. 오늘은 온실에서 비 냄새가 나네요.', voice: 'タオルをどうぞ。今日は温室に雨の匂いがしますね。', expression: 'relieved', motion: 'tilt' },
      ],
      choices: ['온실 안을 둘러본다', '뮤즈에게 저택의 첫 손님 이야기를 묻는다'],
    },
  ],
});
