// 증량 엔진: 목표별 기본 처방 + 이중 점진 과부하(횟수 → 무게) + 세트 느낌(쉬움/적당/힘듦) 반영 + 정체 시 감량·디로드
// 내부 계산은 RPE(10 = 한계, 8 = 2회 남음)로 하고, 화면에는 말로만 보여 줌
// 화면과 상관없는 순수 계산만 있습니다. (node로도 테스트 가능)

export const GOALS = {
  strength: {
    label: '근력', desc: '무거운 무게를 적은 횟수로. 1RM을 올리는 게 목표',
    compound: { sets: 5, repMin: 3, repMax: 5, rpe: 8, rest: 180 },
    isolation: { sets: 3, repMin: 6, repMax: 10, rpe: 8, rest: 90 },
  },
  hypertrophy: {
    label: '근비대', desc: '근육 크기. 중간 무게로 충분한 볼륨',
    compound: { sets: 4, repMin: 8, repMax: 12, rpe: 8, rest: 120 }, // 사용자: 근비대는 8~12회
    isolation: { sets: 3, repMin: 10, repMax: 15, rpe: 9, rest: 75 }, // 레터럴 레이즈 같은 작은 근육은 10~15회
  },
  endurance: {
    label: '근지구력', desc: '가벼운 무게로 오래, 많이',
    compound: { sets: 3, repMin: 12, repMax: 20, rpe: 7, rest: 60 },
    isolation: { sets: 3, repMin: 15, repMax: 25, rpe: 8, rest: 45 },
  },
  health: {
    label: '다이어트·건강', desc: '체지방 감량 중 근육 유지, 전반적인 체력',
    compound: { sets: 3, repMin: 8, repMax: 12, rpe: 7, rest: 90 },
    isolation: { sets: 3, repMin: 12, repMax: 15, rpe: 8, rest: 60 },
  },
};

export const LEVELS = {
  beginner: { label: '초급', desc: '꾸준히 한 지 6개월 미만', deloadEvery: 8, setDelta: -1, rpeDelta: -0.5 },
  intermediate: { label: '중급', desc: '6개월~2년', deloadEvery: 6, setDelta: 0, rpeDelta: 0 },
  advanced: { label: '고급', desc: '2년 이상, 증량이 느려짐', deloadEvery: 5, setDelta: 0, rpeDelta: 0.5 },
};

// 장비: 이름과 기본 증량 단위(kg)
export const EQUIPMENT = {
  barbell: { label: '바벨', step: 2.5 },
  dumbbell: { label: '덤벨 · 한 개 무게', step: 2 },
  kettlebell: { label: '케틀벨', step: 4 },
  machine: { label: '머신(핀 꽂는)', step: 5 }, // 핀 한 칸 무게·추가판은 종목마다 stack/addOn으로
  plate: { label: '원판 머신 · 한쪽 무게', step: 2.5, perSide: true }, // 무게는 한쪽에 꽂은 원판 기준
  plateTotal: { label: '원판 머신 · 양쪽 합계', step: 5 }, // 레그 프레스처럼 양쪽 원판을 합쳐서 적는 머신 (양쪽 2.5씩 = 5)
  cable: { label: '케이블', step: 2.5 },
  smith: { label: '스미스머신', step: 2.5 },
  bodyweight: { label: '맨몸(+중량)', step: 2.5 },
  other: { label: '기타', step: 2.5 },
};
const STEP = Object.fromEntries(Object.entries(EQUIPMENT).map(([k, v]) => [k, v.step]));

// type: compound(다관절) / isolation(단관절), body: upper / lower
export const LIBRARY = [
  { id: 'squat', name: '바벨 백스쿼트', type: 'compound', body: 'lower', eq: 'barbell', inc: 2.5 },
  { id: 'deadlift', name: '컨벤셔널 데드리프트', type: 'compound', body: 'lower', eq: 'barbell', inc: 2.5 },
  { id: 'rdl', name: '루마니안 데드리프트', type: 'compound', body: 'lower', eq: 'barbell', inc: 2.5 },
  { id: 'legpress', name: '레그 프레스', type: 'compound', body: 'lower', eq: 'machine', inc: 10 },
  { id: 'bss', name: '불가리안 스플릿 스쿼트', type: 'compound', body: 'lower', eq: 'dumbbell', inc: 2 },
  { id: 'hipthrust', name: '바벨 힙 쓰러스트', type: 'compound', body: 'lower', eq: 'barbell', inc: 5 },
  { id: 'legext', name: '레그 익스텐션', type: 'isolation', body: 'lower', eq: 'machine', inc: 5 },
  { id: 'legcurl', name: '라잉 레그컬', type: 'isolation', body: 'lower', eq: 'machine', inc: 5 },
  { id: 'calf', name: '스탠딩 카프 레이즈', type: 'isolation', body: 'lower', eq: 'machine', inc: 5 },
  { id: 'smithsquat', name: '스미스 스쿼트', type: 'compound', body: 'lower', eq: 'smith', inc: 5 },
  { id: 'hacksquat', name: '핵 스쿼트', type: 'compound', body: 'lower', eq: 'plate', inc: 2.5 },
  { id: 'vsquat', name: '리버스 브이 스쿼트', type: 'compound', body: 'lower', eq: 'plate', inc: 2.5 },
  { id: 'pendulum', name: '펜듈럼 스쿼트', type: 'compound', body: 'lower', eq: 'plate', inc: 2.5 },
  { id: 'seatedcurl', name: '시티드 레그컬', type: 'isolation', body: 'lower', eq: 'machine', inc: 5 },
  { id: 'abductor', name: '힙 어브덕션 머신', type: 'isolation', body: 'lower', eq: 'machine', inc: 5 },
  { id: 'lunge', name: '덤벨 워킹 런지', type: 'compound', body: 'lower', eq: 'dumbbell', inc: 2 },
  { id: 'stepup', name: '덤벨 스텝업', type: 'compound', body: 'lower', eq: 'dumbbell', inc: 2 },
  { id: 'bench', name: '바벨 벤치프레스', type: 'compound', body: 'upper', eq: 'barbell', inc: 2.5 },
  { id: 'incdb', name: '인클라인 덤벨 프레스', type: 'compound', body: 'upper', eq: 'dumbbell', inc: 2 },
  { id: 'ohp', name: '오버헤드 프레스', type: 'compound', body: 'upper', eq: 'barbell', inc: 2.5 },
  { id: 'chestpress', name: '체스트 프레스 머신', type: 'compound', body: 'upper', eq: 'machine', inc: 5 },
  { id: 'hsbench', name: '해머 벤치 프레스', type: 'compound', body: 'upper', eq: 'plate', inc: 2.5 },
  { id: 'hsincline', name: '해머 스트렝스 인클라인 체스트 프레스', type: 'compound', body: 'upper', eq: 'plate', inc: 2.5 },
  { id: 'hsshoulder', name: '해머 스트렝스 숄더 프레스', type: 'compound', body: 'upper', eq: 'plate', inc: 2.5 },
  { id: 'hsrow', name: '해머 스트렝스 원 암 하이 로우', type: 'compound', body: 'upper', eq: 'plate', inc: 2.5 },
  { id: 'hspulldown', name: '해머 스트렝스 원 암 와이드 풀다운', type: 'compound', body: 'upper', eq: 'plate', inc: 2.5 },
  { id: 'mtsrow', name: '해머 스트렝스 MTS 원 암 로우', type: 'compound', body: 'upper', eq: 'plate', inc: 2.5 },
  { id: 'rearmachine', name: '벤트 오버 레터럴 레이즈 머신', type: 'isolation', body: 'upper', eq: 'plate', inc: 2.5 },
  { id: 'dbshoulder', name: '덤벨 숄더 프레스', type: 'compound', body: 'upper', eq: 'dumbbell', inc: 2 },
  { id: 'row', name: '바벨 로우', type: 'compound', body: 'upper', eq: 'barbell', inc: 5 },
  { id: 'latpull', name: '랫 풀다운', type: 'compound', body: 'upper', eq: 'cable', inc: 5 },
  { id: 'cablerow', name: '시티드 케이블 로우', type: 'compound', body: 'upper', eq: 'cable', inc: 5 },
  { id: 'dbrow', name: '원암 덤벨 로우', type: 'compound', body: 'upper', eq: 'dumbbell', inc: 2 },
  { id: 'pullup', name: '풀업(중량)', type: 'compound', body: 'upper', eq: 'bodyweight', inc: 2.5 },
  { id: 'tbarrow', name: 'T바 로우', type: 'compound', body: 'upper', eq: 'machine', inc: 5 },
  { id: 'straightarm', name: '스트레이트 암 풀다운', type: 'isolation', body: 'upper', eq: 'cable', inc: 2.5 },
  { id: 'shoulderpressm', name: '숄더 프레스 머신', type: 'compound', body: 'upper', eq: 'machine', inc: 5 },
  { id: 'pecdeck', name: '펙덱 플라이', type: 'isolation', body: 'upper', eq: 'machine', inc: 5 },
  { id: 'lateral', name: '사이드 레터럴 레이즈', type: 'isolation', body: 'upper', eq: 'dumbbell', inc: 1 },
  { id: 'fly', name: '케이블 플라이', type: 'isolation', body: 'upper', eq: 'cable', inc: 2.5 },
  { id: 'facepull', name: '페이스 풀', type: 'isolation', body: 'upper', eq: 'cable', inc: 2.5 },
  { id: 'reardelt', name: '리어 델트 플라이', type: 'isolation', body: 'upper', eq: 'machine', inc: 5 },
  { id: 'bbcurl', name: '바벨 컬', type: 'isolation', body: 'upper', eq: 'barbell', inc: 2.5 },
  { id: 'dbcurl', name: '덤벨 컬', type: 'isolation', body: 'upper', eq: 'dumbbell', inc: 1 },
  { id: 'pushdown', name: '트라이셉스 푸시다운', type: 'isolation', body: 'upper', eq: 'cable', inc: 2.5 },
  { id: 'ohtri', name: '오버헤드 트라이셉스 익스텐션', type: 'isolation', body: 'upper', eq: 'cable', inc: 2.5 },
  { id: 'cablecrunch', name: '케이블 크런치', type: 'isolation', body: 'upper', eq: 'cable', inc: 5 },
];

const LIB = Object.fromEntries(LIBRARY.map((e) => [e.id, e]));

// 운동일마다 목표를 따로 정한 분할 (goal이 null이면 기본 목표)
const M = (name, type, eq, inc, o) => ({ custom: { name, type, eq, inc }, o });
export const SPLITS = [
  {
    id: 'my-machine', label: '내 머신 루틴: 하체 / 등 / 가슴 / 어깨 / 이두 / 삼두', desc: '날마다 부위를 골라서 · 지금 하는 종목과 무게로 시작 · 하체는 근력, 상체는 근비대', days: [
      { name: '하체', goal: 'strength', memo: '근력 향상 + 하체를 잘 쓰기', ex: [
        M('레그 프레스', 'compound', 'plateTotal', 5, { sets: 4, repMin: 6, repMax: 8, rest: 150, weight: 80 }),
        M('리버스 브이 스쿼트', 'compound', 'plate', 2.5, { sets: 4, repMin: 6, repMax: 8, rest: 150, weight: 45 }),
        M('해머 스트렝스 불가리안 스플릿 스쿼트', 'compound', 'plate', 2.5, { sets: 4, repMin: 8, repMax: 12, rest: 90, weight: 5, memo: '한 다리씩' }),
        M('레그 익스텐션', 'isolation', 'machine', 7, { sets: 4, repMin: 10, repMax: 12, rest: 75, weight: 40, stack: 7, base: 5, addOn: 2 }),
      ] },
      { name: '등', goal: 'hypertrophy', memo: '', ex: [
        M('랫 풀다운', 'compound', 'machine', 7, { sets: 4, repMin: 8, repMax: 12, weight: 47, memo: '해머 스트렝스', stack: 7, addOn: 2 }),
        M('시티드 케이블 로우', 'compound', 'machine', 5, { sets: 4, repMin: 8, repMax: 12, weight: 35 }),
        M('해머 스트렝스 원 암 프론트 랫 풀다운', 'compound', 'plate', 2.5, { sets: 4, repMin: 8, repMax: 12, weight: 25, memo: '한 팔 기준' }),
        M('해머 스트렝스 MTS 원 암 로우', 'compound', 'plate', 2.5, { sets: 4, repMin: 8, repMax: 12, weight: 35, memo: '한 팔 기준' }),
        M('해머 스트렝스 원 암 와이드 풀다운', 'compound', 'plate', 2.5, { sets: 4, repMin: 8, repMax: 12, weight: 30, memo: '한 팔 기준' }),
      ] },
      { name: '가슴', goal: 'hypertrophy', memo: '', ex: [
        M('해머 벤치 프레스', 'compound', 'plate', 2.5, { sets: 4, repMin: 8, repMax: 12, weight: 20 }),
        M('해머 스트렝스 인클라인 체스트 프레스', 'compound', 'plate', 2.5, { sets: 4, repMin: 8, repMax: 12, weight: 10 }),
        M('펙 플라이 머신', 'isolation', 'machine', 7, { sets: 4, repMin: 10, repMax: 15, rest: 75, weight: 26, memo: '해머 스트렝스 핀 머신', stack: 7, base: 5, addOn: 2 }),
      ] },
      { name: '어깨', goal: 'hypertrophy', memo: '', ex: [
        M('해머 스트렝스 숄더 프레스', 'compound', 'plate', 2.5, { sets: 4, repMin: 8, repMax: 12, weight: 10 }),
        M('벤트 오버 레터럴 레이즈 머신', 'isolation', 'plate', 2.5, { sets: 4, repMin: 10, repMax: 15, rest: 60, weight: 5 }),
      ] },
      { name: '이두', goal: 'hypertrophy', memo: '', ex: [] },
      { name: '삼두', goal: 'hypertrophy', memo: '', ex: [] },
    ],
  },
  {
    id: 'legs-back-chest', label: '하체 / 등 / 가슴+어깨', desc: '주 3회 · 하체는 근력, 상체는 근비대', days: [
      { name: '하체', goal: 'strength', memo: '근력 향상 + 하체를 잘 쓰기 (한 다리 운동 포함)',
        ex: ['squat', ['rdl', { sets: 3, repMin: 5, repMax: 8, rest: 150 }], ['bss', { sets: 3, repMin: 6, repMax: 10, rest: 90 }], ['legcurl', { repMin: 8, repMax: 12 }], ['calf', { repMin: 8, repMax: 12 }]] },
      { name: '등', goal: 'hypertrophy', memo: '', ex: ['latpull', 'row', ['cablerow', { sets: 3 }], ['dbrow', { sets: 3 }], 'straightarm'] },
      { name: '가슴+어깨', goal: 'hypertrophy', memo: '', ex: ['bench', 'incdb', 'dbshoulder', 'fly', 'lateral', 'reardelt'] },
    ],
  },
];

const TEMPLATES = {
  2: [
    { name: '전신 A', ex: ['squat', 'bench', 'row', 'lateral', 'pushdown'] },
    { name: '전신 B', ex: ['rdl', 'ohp', 'latpull', 'legcurl', 'dbcurl'] },
  ],
  3: [
    { name: '전신 A', ex: ['squat', 'bench', 'row', 'lateral', 'pushdown'] },
    { name: '전신 B', ex: ['deadlift', 'ohp', 'latpull', 'legcurl', 'dbcurl'] },
    { name: '전신 C', ex: ['legpress', 'incdb', 'cablerow', 'facepull', 'calf'] },
  ],
  4: [
    { name: '상체 A', ex: ['bench', 'row', 'ohp', 'latpull', 'pushdown', 'dbcurl'] },
    { name: '하체 A', ex: ['squat', 'rdl', 'legext', 'legcurl', 'calf'] },
    { name: '상체 B', ex: ['incdb', 'cablerow', 'dbshoulder', 'pullup', 'lateral', 'bbcurl'] },
    { name: '하체 B', ex: ['deadlift', 'legpress', 'bss', 'legcurl', 'cablecrunch'] },
  ],
  5: [
    { name: '밀기', ex: ['bench', 'ohp', 'incdb', 'lateral', 'pushdown'] },
    { name: '당기기', ex: ['deadlift', 'latpull', 'cablerow', 'facepull', 'bbcurl'] },
    { name: '하체', ex: ['squat', 'rdl', 'legext', 'legcurl', 'calf'] },
    { name: '상체', ex: ['incdb', 'row', 'dbshoulder', 'fly', 'dbcurl', 'ohtri'] },
    { name: '하체+코어', ex: ['legpress', 'hipthrust', 'bss', 'legcurl', 'cablecrunch'] },
  ],
  6: [
    { name: '밀기 A', ex: ['bench', 'ohp', 'incdb', 'lateral', 'pushdown'] },
    { name: '당기기 A', ex: ['deadlift', 'latpull', 'cablerow', 'facepull', 'bbcurl'] },
    { name: '하체 A', ex: ['squat', 'rdl', 'legext', 'legcurl', 'calf'] },
    { name: '밀기 B', ex: ['incdb', 'dbshoulder', 'chestpress', 'fly', 'ohtri'] },
    { name: '당기기 B', ex: ['row', 'pullup', 'dbrow', 'reardelt', 'dbcurl'] },
    { name: '하체 B', ex: ['legpress', 'hipthrust', 'bss', 'legcurl', 'cablecrunch'] },
  ],
};

// 세트 느낌: 사용자는 쉬움/적당/힘듦만 고르고, 계산은 종목의 목표 강도(RPE)에 맞춰 숫자로 바꿔서 함
export const FEEL = {
  light: { label: '쉬움', hint: '정말 쉬워서 몇 개든 더 할 수 있었어요' },
  ok: { label: '적당', hint: '쉽진 않았지만 쉬지 않고 한 번에 끝냈어요' },
  heavy: { label: '힘듦', hint: '한 번에 못 끝내고 중간에 쉬었다가 채웠어요' },
};
export function feelToRpe(feel, target = 8) {
  if (feel === 'light') return Math.max(5, target - 3); // 몇 개든 더 가능
  if (feel === 'heavy') return 10; // 중간에 쉬었다 채움 = 연속으로는 실패
  if (feel === 'ok') return target;
  return null;
}
export const feelOf = (set) => set.feel || (set.rpe ? (set.rpe <= 7 ? 'light' : set.rpe >= 9.5 ? 'heavy' : 'ok') : null);
// 목표 강도를 말로: 세트 끝에 몇 번 더 할 힘을 남기는지
export function effortTxt(rpe) {
  if (rpe >= 10) return '한계까지';
  if (rpe >= 9) return '1회 남기고';
  if (rpe >= 8) return '1~2회 남기고';
  if (rpe >= 7) return '2~3회 남기고';
  return '3회 이상 남기고';
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/* ----- 실제로 맞출 수 있는 무게 -----
 * 핀 머신: stack(핀 한 칸 kg) + 추가판(addKg, 기본 2.5) addOn개 → k×stack + j×addKg
 *   예: 7kg 스택 + 2.5kg 추가판 2개 → 7, 9.5, 12, 14, 16.5, 19, 21 …
 *   base(맨 윗칸 무게)가 있으면 base + k×stack + j×addKg (예: 5·12·19·26… 스택 → base 5, stack 7)
 * 그 밖: inc(증량 단위)의 배수 */
const r2 = (v) => Math.round(v * 100) / 100;
export function weightLadder(ex, upto) {
  const st = Number(ex.stack) || 0;
  if (ex.eq !== 'machine' || st <= 0) return null;
  const n = Math.max(0, Math.min(6, Math.round(Number(ex.addOn) || 0))), a = Number(ex.addKg) || 2.5;
  const b = Number(ex.base) > 0 ? Number(ex.base) : 0;
  const out = new Set();
  for (let k = 0; b + k * st <= upto + st; k++) for (let j = 0; j <= n; j++) out.add(r2(b + k * st + j * a));
  return [...out].sort((x, y) => x - y);
}
// w보다 times단계 위의 무게
export function stepUp(ex, w, times = 1) {
  const lad = weightLadder(ex, w * 1.5 + 60);
  if (!lad) { const s = ex.inc || 2.5; return roundTo(w + s * times, s); }
  const above = lad.filter((v) => v > w + 1e-9);
  return above[Math.min(times, above.length) - 1] ?? w;
}
// w 이하에서 맞출 수 있는 가장 무거운 무게
export function floorWeight(ex, w) {
  const lad = weightLadder(ex, w + 60);
  if (!lad) { const s = ex.inc || STEP[ex.eq] || 2.5; return r2(Math.floor(w / s + 1e-9) * s); }
  return lad.filter((v) => v <= w + 1e-9).at(-1) ?? 0;
}
// 가장 가까운 맞출 수 있는 무게 (AI가 준 무게 맞추기)
export function snapWeight(ex, w) {
  const lad = weightLadder(ex, w + 60);
  if (!lad) return null;
  return lad.reduce((b, v) => (Math.abs(v - w) < Math.abs(b - w) ? v : b), lad[0]);
}
// 사람이 읽는 기구 설명
export const stackTxt = (ex) => (weightLadder(ex, 0) ? `${+ex.base > 0 ? `맨 윗칸 ${+ex.base}kg, ` : ''}핀 한 칸 ${+ex.stack}kg${ex.addOn ? ` + 추가판 ${+(ex.addKg || 2.5)}kg×${ex.addOn}` : ''}` : '');

export function roundTo(w, step) {
  if (!step) return Math.round(w * 10) / 10;
  return Math.round(Math.round(w / step) * step * 100) / 100;
}

// 목표·수준에 맞는 기본 처방
export function prescription(goal, level, type) {
  const g = GOALS[goal] || GOALS.hypertrophy;
  const l = LEVELS[level] || LEVELS.intermediate;
  const p = { ...(g[type] || g.compound) };
  p.sets = Math.max(2, p.sets + l.setDelta);
  p.rpe = Math.min(10, Math.max(6, p.rpe + l.rpeDelta));
  return p;
}

// 키가 없을 때 이름만 보고 기구·종류를 짐작
export function guessExercise(name) {
  const n = name.replace(/\s/g, '');
  const iso = /(레이즈|컬|익스텐션|플라이|크로스오버|펙덱|푸시다운|킥백|크런치|어브덕|어덕|카프|풀오버|스트레이트암|리어델트)/.test(n);
  let eq = 'machine';
  if (/셀렉|핀머신|시티드(케이블)?로우/i.test(n)) eq = 'machine';
  else if (/덤벨/.test(n)) eq = 'dumbbell';
  else if (/레터럴레이즈|사이드레이즈|프론트레이즈|해머컬|컨센트레이션컬/.test(n) && !/머신|케이블|해머스트렝스/.test(n)) eq = 'dumbbell';
  else if (/케틀벨/.test(n)) eq = 'kettlebell';
  else if (/바벨|데드리프트|백스쿼트|프론트스쿼트/.test(n)) eq = 'barbell';
  else if (/스미스/.test(n)) eq = 'smith';
  else if (/케이블|푸시다운|페이스풀|풀다운/.test(n) && !/해머|머신|원암/.test(n)) eq = 'cable';
  else if (/레그프레스/.test(n)) eq = 'plateTotal';
  else if (/해머|원판|브이스쿼트|핵스쿼트|펜듈럼|T바/.test(n)) eq = 'plate';
  else if (/풀업|친업|딥스/.test(n)) eq = 'bodyweight';
  const lower = /(스쿼트|레그|런지|데드|힙|카프|스텝업|어브덕|어덕|글루트)/.test(n);
  // 사용자 헬스장: 바벨 스쿼트·데드리프트만 1.25kg 원판이 있어 합계 2.5kg씩, 다른 바벨은 2.5kg 원판뿐이라 합계 5kg씩
  const inc = eq === 'barbell' ? (/스쿼트|데드/.test(n) ? 2.5 : 5) : STEP[eq]; // 원판 머신은 한쪽 2.5kg씩
  return { name: name.trim(), type: iso ? 'isolation' : 'compound', eq, inc, body: lower ? 'lower' : 'upper' };
}

export const dayGoal = (day, profile) => (day && GOALS[day.goal] ? day.goal : profile.goal);

// goal: 운동일 목표(없으면 기본 목표)
export function makeExercise(libOrCustom, profile, overrides = {}, goal = profile.goal) {
  const base = typeof libOrCustom === 'string' ? LIB[libOrCustom] : libOrCustom;
  const type = base.type === 'isolation' ? 'isolation' : 'compound';
  const p = prescription(goal, profile.level, type);
  const eq = EQUIPMENT[base.eq] ? base.eq : 'machine';
  return {
    id: uid(),
    libId: base.id || null,
    name: base.name,
    type, eq,
    sets: p.sets, repMin: p.repMin, repMax: p.repMax, rpe: p.rpe, rest: p.rest,
    inc: base.inc || STEP[eq] || 2.5,
    weight: null, // 처음엔 비워 두고 첫 운동에서 맞춤
    failStreak: 0,
    memo: '',
    ...overrides,
  };
}

export function templateProgram(profile, splitId) {
  const split = SPLITS.find((x) => x.id === splitId);
  if (split) {
    return {
      id: uid(), name: split.label, source: 'template', createdAt: new Date().toISOString(), notes: '',
      days: split.days.map((d) => ({
        id: uid(), name: d.name, goal: d.goal, memo: d.memo,
        exercises: d.ex.map((x) => (x.custom ? makeExercise(x.custom, profile, x.o, d.goal)
          : Array.isArray(x) ? makeExercise(x[0], profile, x[1], d.goal) : makeExercise(x, profile, {}, d.goal))),
      })),
    };
  }
  const n = Math.min(6, Math.max(2, Number(profile.days) || 3));
  const days = TEMPLATES[n].map((d) => ({
    id: uid(), name: d.name, goal: profile.goal, memo: '', exercises: d.ex.map((id) => makeExercise(id, profile)),
  }));
  return {
    id: uid(), name: `${GOALS[profile.goal]?.label || ''} 주 ${n}회 ${n <= 3 ? '전신' : n === 4 ? '상하체 분할' : '분할'} 프로그램`,
    source: 'template', createdAt: new Date().toISOString(), days, notes: '',
  };
}

// e1RM: 남은 반복(RIR = 10 - RPE)까지 더한 Epley 추정치
export function e1rm(w, reps, rpe) {
  if (!w || !reps) return 0;
  const rir = rpe ? Math.max(0, 10 - rpe) : 0;
  return Math.round(w * (1 + (reps + rir) / 30) * 10) / 10;
}

// 웜업이 아닌, 실제로 한 작업 세트
export const workSets = (sets) => (sets || []).filter((s) => s.done && !s.warmup && Number(s.reps) > 0);

// 작업 무게: 가장 많이 한 무게 (같으면 더 무거운 쪽). 마지막에 내린 드롭 세트에 끌려가지 않게.
export function workingWeight(sets) {
  const cnt = new Map();
  for (const s of sets) { const w = Number(s.w) || 0; cnt.set(w, (cnt.get(w) || 0) + 1); }
  let best = 0, n = -1;
  for (const [w, c] of cnt) if (c > n || (c === n && w > best)) { best = w; n = c; }
  return best;
}

/**
 * 한 종목의 오늘 기록을 보고 다음 처방을 정한다.
 * ex: 프로그램의 종목(sets, repMin, repMax, rpe, inc, weight, failStreak)
 * sets: [{ w, reps, rpe, done }]
 * 반환: { action: up|up2|hold|more|down|skip, nextWeight, failStreak, reason }
 */
export function decide(ex, sets, opts = {}) {
  const d = decideCore(ex, sets, opts);
  // 다음 운동 때 세트마다 할 정확한 횟수
  const done = workSets(sets);
  const atW = done.filter((s) => Number(s.w) === workingWeight(done));
  const base = atW.length ? Math.round(atW.reduce((a, s) => a + Number(s.reps), 0) / atW.length) : ex.repMin;
  const heavy = done.some((s) => feelOf(s) === 'heavy');
  const easy = done.length && done.every((s) => feelOf(s) === 'light');
  const lim = (r) => Math.max(ex.repMin, Math.min(ex.repMax, r));
  d.nextReps = ({
    up: ex.repMin, up2: ex.repMin, down: lim(ex.repMin + 2), skip: null,
    hold: lim(base), more: lim(base + (heavy ? 0 : easy ? 2 : 1)),
  })[d.action] ?? null;
  if (opts.deload) d.nextReps = null;
  return d;
}

function decideCore(ex, sets, opts = {}) {
  const done = workSets(sets);
  const cur = ex.weight;
  if (opts.deload) {
    return { action: 'hold', nextWeight: cur, failStreak: ex.failStreak || 0, reason: '디로드 세션이라 무게는 그대로 두고 회복에 집중했어요.' };
  }
  if (!done.length) {
    return { action: 'skip', nextWeight: cur, failStreak: ex.failStreak || 0, reason: '기록이 없어 처방을 바꾸지 않았어요.' };
  }
  const w = workingWeight(done);
  const rpes = done.filter((s) => s.rpe).map((s) => Number(s.rpe));
  const rpe = rpes.length ? Math.max(...rpes) : null; // 가장 힘들었던 세트 기준
  const allSets = done.length >= ex.sets;
  const allTop = allSets && done.every((s) => s.reps >= ex.repMax);
  const missed = done.filter((s) => s.reps < ex.repMin || feelOf(s) === 'heavy').length;
  const target = ex.rpe || 8;
  const totalReps = done.reduce((a, s) => a + Number(s.reps), 0);
  const fmt = (n) => `${+n.toFixed(2)}kg`;

  // 1) 힘듦(중간에 쉬었다 채움)이거나 최소 횟수 미달인 세트가 절반 이상 → 실패 누적, 2번 연속이면 감량
  if (missed >= Math.ceil(ex.sets / 2)) {
    const streak = (ex.failStreak || 0) + 1;
    if (streak >= 2) {
      const next = floorWeight(ex, w * 0.9);
      return {
        action: 'down', nextWeight: next, failStreak: 0,
        reason: `두 번 연속 절반 넘는 세트를 한 번에 못 끝냈어요. 10% 내린 ${fmt(next)}로 자세와 횟수를 다시 쌓으면 금방 넘어섭니다.`,
      };
    }
    return {
      action: 'hold', nextWeight: w, failStreak: streak,
      reason: `절반 넘는 세트를 중간에 쉬었다가 채웠어요. 컨디션 탓일 수 있으니 같은 무게로 한 번 더 해 보고, 또 그러면 무게를 내려요.`,
    };
  }

  // 2) 모든 세트에서 목표 상한 횟수를 채움 → 증량
  if (allTop) {
    // 범위 상한보다 훨씬 많이 했으면(3회 이상 초과) 한 단계가 아니라 상한 횟수에 맞는 무게로 크게 올림
    const minReps = Math.min(...done.map((s) => Number(s.reps)));
    if ((rpe == null || rpe <= target) && minReps >= ex.repMax + 3 && w > 0) {
      const est = floorWeight(ex, w * (1 + minReps / 30) / (1 + ex.repMax / 30));
      const next = Math.max(est, stepUp(ex, w, 1));
      return {
        action: 'up2', nextWeight: next, failStreak: 0,
        reason: `${ex.repMax}회 목표인데 ${minReps}회씩 했어요. ${fmt(next)}로 크게 올리고 ${ex.repMin}회부터 해요.`,
      };
    }
    if (rpe == null || rpe <= target) {
      const big = rpe != null && rpe <= target - 2;
      const next = stepUp(ex, w, big ? 2 : 1);
      const jump = w > 0 ? (next - w) / w : 0;
      const jumpNote = jump >= 0.12 ? ` 한 번에 ${Math.round(jump * 100)}% 오르는 거라 처음엔 ${ex.repMin}회 근처만 해도 충분해요.` : '';
      return {
        action: big ? 'up2' : 'up', nextWeight: next, failStreak: 0,
        reason: (big
          ? `${ex.sets}세트 모두 ${ex.repMax}회를 채웠고 모두 쉬웠어요. 두 단계 올려 ${fmt(next)}부터 ${ex.repMin}회 이상을 목표로 하세요.`
          : `${ex.sets}세트 모두 ${ex.repMax}회를 채웠어요. ${fmt(next)}로 올리고 다시 ${ex.repMin}회부터 쌓아 가세요.`) + jumpNote,
      };
    }
    return {
      action: 'hold', nextWeight: w, failStreak: 0,
      reason: `횟수는 다 채웠지만 중간에 쉰 세트가 있었어요. 같은 무게로 한 번 더 쉬지 않고 채우면 올립니다.`,
    };
  }

  // 3) 범위 안 → 같은 무게로 횟수 늘리기 (모두 쉬웠고 범위 중간 이상이면 바로 증량)
  const easy = rpe != null && rpe <= target - 2 && done.every((s) => s.reps >= ex.repMin);
  if (easy && allSets && done.every((s) => s.reps >= (ex.repMin + ex.repMax) / 2)) {
    const next = stepUp(ex, w, 1);
    return {
      action: 'up', nextWeight: next, failStreak: 0,
      reason: `모든 세트가 쉬웠어요. 횟수를 더 늘리기보다 ${fmt(next)}로 올려요.`,
    };
  }
  return {
    action: 'more', nextWeight: w, failStreak: 0,
    reason: easy
      ? `쉬웠어요. 같은 무게로 세트마다 2회씩 더 해서 ${ex.repMax}회에 빨리 도달하세요.`
      : `총 ${totalReps}회. 같은 무게로 세트마다 1회씩 더 늘려 ${ex.sets}세트 × ${ex.repMax}회를 채우면 증량합니다.`,
  };
}

// 오늘 세트별 목표 횟수(지난 기록이 있으면 +1회, 없으면 하한)
export function suggestReps(ex, lastSets) {
  const out = [];
  const work = (lastSets || []).filter((s) => !s.warmup);
  const same = work.filter((s) => s.done && s.reps && Number(s.w) === Number(ex.weight));
  for (let i = 0; i < ex.sets; i++) {
    // 같은 순번 세트가 다른 무게(드롭 세트 등)였으면 같은 무게로 한 마지막 세트를 기준으로
    const at = work[i];
    const prev = at && at.done && at.reps && Number(at.w) === Number(ex.weight) ? at : same.at(-1);
    if (prev) {
      out.push(Math.min(ex.repMax, Math.max(ex.repMin, Number(prev.reps) + 1)));
    } else out.push(ex.repMin);
  }
  return out;
}

// 디로드: 세트 절반, 가볍게(목표 RPE 6)
export function deloadPlan(ex) {
  return { ...ex, sets: Math.max(1, Math.ceil(ex.sets / 2)), rpe: 6 };
}

export function deloadDue(state, profile) {
  const every = (LEVELS[profile.level] || LEVELS.intermediate).deloadEvery;
  const perWeek = Math.max(1, Number(profile.days) || 3);
  return (state.sessionsSinceDeload || 0) >= every * perWeek;
}

export function sessionVolume(session) {
  let v = 0;
  for (const e of session.entries) for (const s of e.sets) if (s.done && !s.warmup) v += (Number(s.w) || 0) * (Number(s.reps) || 0);
  return Math.round(v);
}

// 부위 짐작 (웜업을 어디서 다시 할지 정할 때)
export function regionOf(ex) {
  const n = String(ex.name || '').replace(/\s/g, '');
  if (/(스쿼트|레그|런지|데드|힙|카프|스텝업|어브덕|어덕|글루트|브이스쿼트|핵)/.test(n)) return 'lower';
  if (/(컬|이두|바이셉)/.test(n)) return 'biceps';
  if (/(푸시다운|삼두|킥백|프렌치|스컬|트라이셉|라잉익스텐션|오버헤드익스텐션)/.test(n)) return 'triceps';
  if (/(숄더|어깨|밀리터리|오버헤드|레터럴|델트)/.test(n)) return 'shoulder';
  if (/(벤치|체스트|가슴|플라이|펙|딥스|푸시업)/.test(n)) return 'chest';
  if (/(로우|풀다운|풀업|친업|랫|풀오버)/.test(n)) return 'back';
  return 'other';
}

// 웜업 수준 정하기: 그날 첫 복합운동은 'full', 새 부위의 첫 복합운동은 'one', 나머지는 없음
export function warmupLevels(exercises) {
  const seen = new Set(); let first = true;
  return exercises.map((ex) => {
    if (ex.type === 'isolation' || ex.eq === 'bodyweight') return null;
    const r = regionOf(ex);
    if (first) { first = false; seen.add(r); return 'full'; }
    if (seen.has(r)) return null;
    seen.add(r); return 'one';
  });
}

/**
 * 웜업 세트: 작업 무게의 비율로 점점 올림. 증량 판단·볼륨에는 안 들어감.
 * full: 50%×10, 70%×6 (+근력 목표면 85%×3) / one: 60%×6
 */
export function warmupSets(ex, workWeight, level, goal) {
  const w = Number(workWeight) || 0;
  if (!level || w < 10) return [];
  const steps = level === 'full'
    ? [[0.5, 10], [0.7, 6], ...(goal === 'strength' ? [[0.85, 3]] : [])]
    : [[0.6, 6]];
  const out = [];
  for (const [p, reps] of steps) {
    const kg = floorWeight(ex, w * p);
    if (kg <= 0 || kg >= w || out.some((x) => x.w === kg)) continue;
    out.push({ w: kg, reps, rpe: '', feel: '', done: false, warmup: true });
  }
  return out;
}

/**
 * 운동 중: 방금 한 세트 느낌으로 남은 세트를 바로 조정 (sets는 그 자리에서 바뀜)
 * 힘듦 → 다음 세트 2회 줄임 (이미 최소 횟수면 무게 한 단계 내림)
 * 쉬움 → 다음 세트 무게 한 단계 올림 (한 단계가 12%보다 크면 대신 2회 늘림)
 * 반환: 사용자에게 보여 줄 한 줄, 바뀐 게 없으면 ''
 */
export function adjustNext(plan, sets, si, feel) {
  const cur = sets[si]; if (!cur || cur.warmup) return '';
  const rest = sets.slice(si + 1).filter((s) => !s.done && !s.warmup);
  const w = Number(cur.w) || 0, r = Number(cur.reps) || 0;
  if (!rest.length || !r || feel === 'ok' || !feel) return '';
  const ex = { ...plan };
  if (feel === 'heavy') {
    const nr = r - 2;
    if (nr >= plan.repMin) { for (const s of rest) s.reps = Math.min(Number(s.reps) || nr, nr); return `힘들었으니 다음 세트는 ${nr}회로 줄였어요`; }
    if (w > 0) {
      const nw = floorWeight(ex, w - 0.01);
      if (nw > 0 && nw < w) { for (const s of rest) { s.w = nw; s.reps = r; } return `힘들었으니 다음 세트는 ${nw}kg로 낮췄어요`; }
    }
    return '';
  }
  if (feel === 'light' && w > 0) {
    const nw = stepUp(ex, w, 1);
    if ((nw - w) / w <= 0.12) { for (const s of rest) s.w = Math.max(Number(s.w) || 0, nw); return `쉬웠으니 다음 세트는 ${nw}kg로 올렸어요`; }
    const nr = Math.min(plan.repMax + 2, r + 2);
    for (const s of rest) s.reps = Math.max(Number(s.reps) || 0, nr);
    return `쉬웠으니 다음 세트는 ${nr}회로 늘렸어요`;
  }
  return '';
}
