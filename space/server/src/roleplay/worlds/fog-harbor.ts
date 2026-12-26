import { makeEntry, validateWorld } from '../core/world';

function harborPortraits(person: 'muse' | 'suan') {
  const prefix = `harbor-${person}`;
  return {
    portrait: `${prefix}-normal`,
    expressions: {
      normal: `${prefix}-normal`,
      smile: `${prefix}-smile`,
      laugh: `${prefix}-smile`,
      angry: `${prefix}-angry`,
      sad: `${prefix}-sad`,
      surprised: `${prefix}-surprised`,
      shy: `${prefix}-shy`,
      nervous: `${prefix}-sad`,
      relieved: `${prefix}-smile`,
      tsun: `${prefix}-shy`,
      wink: `${prefix}-smile`,
      sleep: `${prefix}-normal`,
    },
    fallbackExpression: 'normal',
  };
}

export const fogHarbor = validateWorld({
  id: 'fog-harbor',
  version: '21.0',
  name: '안개 항구의 의뢰',
  description: '등대의 불빛이 사라진 항구에서, 뮤즈와 전달품을 맡긴 사람을 찾아 나서는 짧은 모험.',
  author: 'Muse',
  settings: { playerName: '여행자', lorebookScanDepth: 3 },
  variableSets: [{ id: 'journey', name: '여정' }],
  variables: [
    { id: 'health', name: '체력', type: 'number', defaultValue: 60, min: 0, max: 60, setId: 'journey' },
    { id: 'silver', name: '은화', type: 'number', defaultValue: 8, min: 0, setId: 'journey' },
    { id: 'items', name: '소지품', type: 'json', defaultValue: ['마른 성냥'], setId: 'journey' },
    { id: 'quest', name: '의뢰 진행', type: 'string', defaultValue: '의뢰 전', options: ['의뢰 전', '수색 중', '전달 완료'], setId: 'journey' },
    { id: 'affinity', name: '동료 호감도', type: 'number', defaultValue: 10, min: 0, max: 100, setId: 'journey' },
    { id: 'scene', name: '현재 장소', type: 'string', defaultValue: '부두', aiAccess: 'read' },
    { id: 'period', name: '시간대', type: 'string', defaultValue: '낮', options: ['낮', '밤'], aiAccess: 'write',
      updateHints: '이야기에서 낮과 밤이 바뀔 때 갱신한다.' },
  ],
  entries: [
    makeEntry('scout', '길잡이 뮤즈', 'character',
      '뮤즈는 조수와 뱃길을 읽는 길잡이다. 행동이 급할 때 짧은 반말을 쓴다. 위험은 제일 먼저 알려 주고, 떠날지 남을지는 여행자에게 맡긴다. 처음 본 사람에게는 농담을 한 문장만 한다.'),
    makeEntry('keeper', '등대지기 수안', 'character',
      '수안은 대답하기 전에 늘 날씨를 한마디 덧붙인다. 빈 상자도 배달에 쓰며, 맡기는 사람과 받는 사람의 약속을 중요하게 여긴다.'),
    makeEntry('lantern', '푸른 등잔', 'lore',
      '꺼진 등대의 대체 신호다. 푸른 등잔을 세 번 가리면 만조가 지나고 바위 계단이 안전해진다.',
      { alwaysSend: false, keywords: ['등대', '등잔', '만조'] }),
    makeEntry('rope-mark', '세 매듭', 'lore',
      '세 매듭이 있는 밧줄은 썰물에만 드러나는 지름길을 표시한다. 항구 사람들은 이 표식을 옮기지 않는다.',
      { alwaysSend: false, keywords: ['밧줄', '매듭', '지름길'] }),
    makeEntry('pier', '부두의 봉인 상자', 'greeting', '부둣가에서 뮤즈가 납 봉인이 찍힌 상자를 기울여 보인다.'),
    makeEntry('inn', '등대가 보이는 여관', 'greeting', '여관의 물기 어린 창 너머에 불 꺼진 등대가 보인다.',
      { position: 1, initialVariables: { scene: '여관', period: '밤' } }),
  ],
  rules: [
    {
      id: 'rescue', name: '항구 진료소로 이동', trigger: { type: 'state-change', variableId: 'health' },
      conditions: [{ variableId: 'health', operator: 'eq', value: 0 }],
      actions: [
        { type: 'modify-variable', variableId: 'scene', operation: 'set', value: '항구 진료소' },
        { type: 'modify-variable', variableId: 'health', operation: 'set', value: 15 },
        { type: 'send-context', message: '뮤즈의 도움으로 항구 진료소에 도착했다. 다음 장면은 진료소 침상에서 이어진다.' },
        { type: 'notify-player', message: '뮤즈가 당신을 항구 진료소로 데려왔습니다.' },
      ],
    },
  ],
}, {
  tags: ['모험', '항구', '미스터리'],
  presentation: {
    locations: {
      items: [
        {
          id: 'harbor-pier',
          name: '부두',
          background: 'harbor-pier',
          variants: { day: 'harbor-pier', night: 'harbor-pier-night' },
        },
        {
          id: 'harbor-inn',
          name: '여관',
          background: 'harbor-inn',
          variants: { day: 'harbor-inn-day', night: 'harbor-inn' },
        },
        {
          id: 'harbor-clinic',
          name: '항구 진료소',
          background: 'harbor-clinic',
          variants: { day: 'harbor-clinic', night: 'harbor-clinic-night' },
        },
        {
          id: 'harbor-lighthouse-steps',
          name: '등대 계단',
          background: 'harbor-lighthouse-steps',
          variants: { day: 'harbor-lighthouse-steps', night: 'harbor-lighthouse-steps-night' },
        },
        {
          id: 'harbor-lighthouse-lamp',
          name: '등대 등실',
          background: 'harbor-lighthouse-lamp',
          variants: { day: 'harbor-lighthouse-lamp', night: 'harbor-lighthouse-lamp-night' },
        },
      ],
      variable: 'scene',
      timeVariable: 'period',
      timeMap: { 낮: 'day', 밤: 'night' },
      valueMap: {
        부두: 'harbor-pier',
        여관: 'harbor-inn',
        '항구 진료소': 'harbor-clinic',
        '등대 계단': 'harbor-lighthouse-steps',
        '등대 등실': 'harbor-lighthouse-lamp',
      },
      defaultLocation: 'harbor-pier',
    },
    characters: [
      { id: 'muse', name: '뮤즈', aliases: ['길잡이 뮤즈'], ...harborPortraits('muse') },
      { id: 'suan', name: '수안', aliases: ['등대지기 수안'], ...harborPortraits('suan') },
    ],
    stats: {
      health: { tier: 'primary', display: 'bar' },
      silver: { tier: 'primary', display: 'badge' },
      quest: { tier: 'primary', display: 'badge' },
      scene: { tier: 'primary', display: 'text' },
      affinity: { tier: 'detail', display: 'bar' },
      items: { tier: 'detail', display: 'text', hideEmpty: true },
    },
  },
  openings: [
    {
      id: 'pier',
      segments: [
        { kind: 'narration', speaker: null, display: '안개 속 나룻배가 한 번 울린다. 젖은 판자 위로 납 봉인이 빛난다.', expression: 'normal', motion: null, voice: null },
        { kind: 'speech', speaker: '뮤즈', display: '이 상자를 등대지기에게 전해 달래. 길은 내가 알아. 같이 갈래?', voice: 'この箱を灯台守に届けてほしいって。道なら知ってる。一緒に行く？', expression: 'smile', motion: 'nod' },
      ],
      choices: ['봉인이 찍힌 상자를 살핀다', '등대로 가는 길을 묻는다'],
    },
    {
      id: 'inn',
      segments: [
        { kind: 'narration', speaker: null, display: '여관의 유리창에 귀를 대면 파도와 나무 부표가 부딪히는 소리가 난다.', expression: 'normal', motion: null, voice: null },
        { kind: 'speech', speaker: '뮤즈', display: '오늘 밤은 등대가 꺼졌어. 여관주인 말로는 작은 푸른 불이 필요하대.', voice: '今夜は灯台が消えてる。宿の主人によると、小さな青い灯りが必要らしい。', expression: 'nervous', motion: 'lookaround' },
      ],
      choices: ['푸른 등잔을 어디서 구하는지 묻는다', '부두로 나가 조수의 높이를 살핀다'],
    },
  ],
});
