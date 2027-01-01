// AI 코치: Claude API로 (1) 목표에 맞는 프로그램 짜기 (2) 기록을 보고 처방 조정 제안
// API 키는 이 기기의 브라우저 저장소에만 있고, Anthropic API로만 보냅니다.
// SDK는 필요할 때만 불러옵니다(오프라인에서도 앱 나머지는 그대로 동작).

import { GOALS, LEVELS, EQUIPMENT, FEEL, dayGoal, feelOf, stackTxt, weightLadder } from './engine.js';

const MODEL = 'claude-opus-5-5';

let sdkPromise = null;
const loadSdk = () => (sdkPromise ||= import('./vendor/anthropic-sdk.mjs'));

const SYSTEM = `당신은 근거 기반 트레이닝을 하는 한국어 웨이트 트레이닝 코치입니다.
사용자의 목표, 수준, 운동 기록을 보고 세트·횟수·강도(RPE)·무게와 증량 시점을 정합니다.
원칙:
- 점진적 과부하는 이중 점진(횟수 범위 상한을 모든 세트에서 채우면 증량) 방식을 기본으로 합니다.
- 내부 강도는 RPE(10 = 더 이상 못 함, 8 = 2회 남음)로 정합니다.
- 사용자는 RPE를 모릅니다. 세트마다 '쉬움'(정말 쉬워서 몇 개든 더 할 수 있었음), '적당'(쉽진 않았지만 쉬지 않고 한 번에 끝냄), '힘듦'(한 번에 못 끝내고 중간에 쉬었다가 채움 = 목표 횟수를 연속으로는 실패)만 기록합니다.
- 근비대 목표의 횟수 범위는 다관절·큰 근육 8~12회, 레터럴 레이즈·리어 델트처럼 작은 근육 단관절은 10~15회를 기준으로 하세요(사용자가 정한 기준).
- 단, 종목마다 처방된 횟수 범위(repMin–repMax)나 부위·종목 메모에 사용자가 정한 횟수가 있으면 그것이 우선입니다(예: 등은 무겁게 — 데드리프트 3~5회, 바벨 로우·원 암 덤벨 로우 5~8회). 목표 횟수는 반드시 그 범위 안에서 정하세요.
  사용자에게 보이는 문장(reason, summary, note, tips, notes)에는 RPE라는 말이나 RPE 숫자를 쓰지 말고 '쉽게/적당히/힘들게', '몇 회 남기고' 같은 말로 쓰세요.
- 기구가 '원판 머신 · 한쪽 무게'(해머 스트렝스 등)인 종목의 무게는 한쪽에 꽂은 원판 무게입니다(양쪽 합계 아님). 무게·증량 단위·추정 시작 무게도 한쪽 기준으로 쓰세요. 예: 한쪽 +2.5kg = 양쪽 합계 +5kg.
- 기구가 '원판 머신 · 양쪽 합계'(레그 프레스 등)인 종목의 무게는 양쪽 원판을 합친 무게입니다. 증량은 보통 양쪽 2.5kg씩 = 합계 5kg 단위.
- 이 사람의 헬스장 원판: 바벨 스쿼트·데드리프트에만 1.25kg 원판이 있어 합계 2.5kg씩 올릴 수 있고, 그 밖의 바벨·원판 기구는 2.5kg 원판뿐입니다(바벨은 합계 5kg씩, 한쪽 무게 원판 머신은 한쪽 2.5kg씩). 종목의 '증량 단위'를 따르세요.
- 당신은 이 사람의 퍼스널 트레이너입니다. 사용자는 운동(머신) 이름과 목적만 알려 주고, 무게·세트 수·횟수·순서는 당신이 정합니다.
- 사용자는 화면에 표시된 무게와 횟수를 그대로 하고 세트마다 쉬움/적당/힘듦만 알려 줍니다. 그래서 기록의 횟수는 시킨 횟수이고, 실제 여유는 느낌으로 판단하세요.
  횟수는 '8~12회' 같은 범위가 아니라 '10회'처럼 정확한 숫자로 정해 주세요. 종목마다 무게·횟수가 달라도 됩니다.
- 운동 중에 앱이 자동으로 조정합니다: 힘듦이면 다음 세트 2회 줄이거나(최소 횟수면 무게 한 단계 내림), 쉬움이면 다음 세트 무게 한 단계 올림(한 단계가 크면 2회 늘림).
- 보수적으로 판단합니다. 근거 없이 큰 폭으로 올리지 않고, 정체·통증·수면 부족 신호가 있으면 유지나 디로드를 권합니다.
- 통증이나 부상 이야기가 나오면 무리하지 말고 전문가 진료를 권합니다. 의학적 진단은 하지 않습니다.
- 답은 짧고 구체적인 한국어로, 반말 없이 존댓말로 씁니다.`;

const PROGRAM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'notes', 'days'],
  properties: {
    name: { type: 'string', description: '프로그램 이름 (짧게)' },
    notes: { type: 'string', description: '이 프로그램의 진행 방법과 증량 원칙을 3~5문장으로' },
    days: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'goal', 'exercises'],
        properties: {
          name: { type: 'string', description: '예: 상체 A, 하체, 밀기' },
          goal: { type: 'string', enum: Object.keys(GOALS), description: '이 운동일의 목표' },
          exercises: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'type', 'equipment', 'sets', 'repMin', 'repMax', 'rpe', 'restSec', 'incrementKg', 'startWeightKg'],
              properties: {
                name: { type: 'string', description: '한국 헬스장에서 흔히 쓰는 종목 이름' },
                type: { type: 'string', enum: ['compound', 'isolation'] },
                equipment: { type: 'string', enum: Object.keys(EQUIPMENT) },
                sets: { type: 'integer', description: '작업 세트 수 (1~8)' },
                repMin: { type: 'integer', description: '목표 횟수 범위 하한' },
                repMax: { type: 'integer', description: '목표 횟수 범위 상한. 모든 세트에서 채우면 증량' },
                rpe: { type: 'number', description: '목표 RPE (6~10, 0.5 단위)' },
                restSec: { type: 'integer', description: '세트 간 휴식(초)' },
                incrementKg: { type: 'number', description: '한 번 증량할 때 올릴 무게(kg). 덤벨은 한 손 기준' },
                startWeightKg: { type: 'number', description: '추정 시작 무게(kg). 판단할 근거가 없으면 0' },
              },
            },
          },
        },
      },
    },
  },
};

const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'adjustments', 'deloadRecommended', 'tips'],
  properties: {
    summary: { type: 'string', description: '최근 운동 흐름 평가 2~4문장' },
    adjustments: {
      type: 'array',
      description: '바꾸는 게 확실히 나은 것만. 없으면 빈 배열',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['exerciseId', 'field', 'value', 'reason'],
        properties: {
          exerciseId: { type: 'string', description: '프로그램 데이터에 있는 종목 id 그대로' },
          field: { type: 'string', enum: ['weight', 'sets', 'repMin', 'repMax', 'rpe', 'inc', 'rest'] },
          value: { type: 'number' },
          reason: { type: 'string', description: '한 문장' },
        },
      },
    },
    deloadRecommended: { type: 'boolean', description: '다음 한 주를 디로드로 할지' },
    tips: { type: 'array', items: { type: 'string' }, description: '실천할 조언 0~3개' },
  },
};

const TODAY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['note', 'order', 'exercises'],
  properties: {
    note: { type: 'string', description: '오늘 운동 전체에 대한 한두 문장' },
    order: { type: 'array', items: { type: 'string' }, description: '오늘 할 순서대로 exerciseId 전부 (입력 JSON의 id)' },
    exercises: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['exerciseId', 'verdict', 'weightKg', 'sets', 'targetReps', 'restSec', 'reason'],
        properties: {
          exerciseId: { type: 'string', description: '입력 JSON의 id 그대로' },
          restSec: { type: 'integer', description: '이 종목 세트 사이 휴식(초). 목표·무게·종목에 맞게 (근력 다관절 150~180, 근비대 다관절 90~120, 단관절 60~75 정도)' },
          sets: { type: 'integer', description: '오늘 할 작업 세트 수. 보통 처방 세트 수 그대로, 컨디션이 나쁘거나 오래 쉬었으면 줄임' },
          verdict: { type: 'string', enum: ['increase', 'same_again', 'more_reps', 'decrease', 'find_weight'],
            description: 'increase=증량, same_again=같은 무게 한 번 더, more_reps=같은 무게로 횟수 늘리기, decrease=감량, find_weight=기록이 없어 무게 찾기. same_again·more_reps면 weightKg는 지난번 작업 무게 숫자 그대로(47kg이면 47, 2.5 단위로 반올림하지 말 것)' },
          weightKg: { type: 'number', description: '오늘 작업 세트 무게(kg). find_weight면 0' },
          targetReps: { type: 'integer', description: '오늘 세트마다 할 정확한 횟수 (범위 아님)' },
          reason: { type: 'string', description: '판단 근거 한 문장 (지난 기록 숫자를 들어서)' },
        },
      },
    },
  },
};

export function friendlyError(err, Anthropic) {
  if (Anthropic) {
    if (err instanceof Anthropic.AuthenticationError) return 'API 키가 올바르지 않아요. 설정에서 키를 다시 확인해 주세요.';
    if (err instanceof Anthropic.PermissionDeniedError) return '이 API 키로는 이 모델을 쓸 수 없어요. 콘솔에서 권한을 확인해 주세요.';
    if (err instanceof Anthropic.RateLimitError) return '요청이 많아 잠시 막혔어요. 1분쯤 뒤 다시 시도해 주세요.';
    if (err instanceof Anthropic.BadRequestError) return `요청이 거절됐어요: ${err.message}`;
    if (err instanceof Anthropic.APIConnectionError) return '인터넷 연결을 확인해 주세요.';
    if (err instanceof Anthropic.APIError) return `AI 서버 오류(${err.status ?? '?'}). 잠시 뒤 다시 시도해 주세요.`;
  }
  return err?.message || String(err);
}

async function ask({ apiKey, schema, prompt, effort }) {
  const { Anthropic, jsonSchemaOutputFormat } = await loadSdk();
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
  try {
    const res = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // 안전 분류기가 거절하면 서버가 다른 모델로 이어서 처리
      system: SYSTEM,
      output_config: { effort, format: jsonSchemaOutputFormat(schema) },
      messages: [{ role: 'user', content: prompt }],
    });
    if (res.stop_reason === 'refusal') throw new Error('AI가 이 요청에는 답하지 않았어요. 내용을 바꿔 다시 시도해 주세요.');
    if (res.stop_reason === 'max_tokens') throw new Error('답이 너무 길어 중간에 끊겼어요. 다시 시도해 주세요.');
    if (!res.parsed_output) throw new Error('AI 답을 읽지 못했어요. 다시 시도해 주세요.');
    return res.parsed_output;
  } catch (err) {
    throw new Error(friendlyError(err, Anthropic));
  }
}

function profileText(p) {
  return [
    `기본 목표: ${GOALS[p.goal]?.label} (운동일마다 목표가 따로 있으면 그것을 따름)`,
    `수준: ${LEVELS[p.level]?.label} (${LEVELS[p.level]?.desc})`,
    `주당 운동 횟수: ${p.days}회, 1회 운동 시간: 약 ${p.minutes || 60}분`,
    p.sex ? `성별: ${p.sex}` : '',
    p.bodyweight ? `체중: ${p.bodyweight}kg` : '',
    p.lifts ? `알고 있는 무게: ${p.lifts}` : '',
    p.notes ? `기타(부상·장비·선호): ${p.notes}` : '',
    p.gym?.length ? `다니는 헬스장에 있는 기구·머신: ${p.gym.join(', ')}` : '',
  ].filter(Boolean).join('\n');
}

const setTxt = (x) => { const f = feelOf(x); return `${x.w}kg×${x.reps}${f ? `(${FEEL[f].label})` : ''}`; };
// 핀 머신에 스택·추가판이 정해져 있으면 지금 무게 근처에서 맞출 수 있는 무게도 알려 줌
const ladderTxt = (e) => {
  const w = Number(e.weight) || 0; const lad = weightLadder(e, w * 1.4 + 20);
  return lad ? `, 맞출 수 있는 무게: ${lad.filter((v) => v > 0 && v >= w * 0.6 && v <= w * 1.4 + 10).join('/')}kg` : '';
};
const exInfo = (e) => `${e.name} [${EQUIPMENT[e.eq]?.label || e.eq}${stackTxt(e) ? `, ${stackTxt(e)}${ladderTxt(e)}` : ''}${e.memo ? `, 메모: ${e.memo}` : ''}]`;
const dayInfo = (d, profile) => `${d.name} (목표: ${GOALS[dayGoal(d, profile)].label}${d.memo ? `, ${d.memo}` : ''})`;
// 사용자가 운동 중·후에 남긴 메모 (최신순 문자열 배열)
const notesText = (notes) => (notes?.length ? `\n\n사용자가 운동하면서 남긴 메모(최신순, 가장 중요하게 참고):\n${notes.map((n) => `- ${n}`).join('\n')}
메모 반영 방법: 아픈 곳·불편한 곳이 있으면 그 부위·그 종목은 무게를 낮추거나 다른 종목으로 바꾸세요. '너무 쉬웠다/무거웠다', '다음엔 올려 보자' 같은 말은 무게·횟수에 반영하세요. 기구 세팅(시트 높이 등)이나 선호도 따르세요. 메모 때문에 처방을 바꿨으면 reason이나 note에 짧게 그렇다고 쓰세요.` : '');

export async function generateProgram({ apiKey, profile, request, program }) {
  const keep = program?.days?.length
    ? `\n지금 쓰는 운동일 구성(이 이름·목표·순서를 유지하고 종목만 새로 짜 주세요):\n${program.days.map((d) => `- ${dayInfo(d, profile)}`).join('\n')}\n`
    : '';
  const days = program?.days?.length || profile.days;
  const prompt = `아래 사람에게 맞는 헬스장 웨이트 프로그램을 짜 주세요.

${profileText(profile)}
${keep}${request ? `\n추가 요청: ${request}\n` : ''}
조건:
- 운동일은 정확히 ${days}개, 하루 종목은 4~7개, 정해진 시간 안에 끝나도록.
- 운동일마다 goal을 정하고, 세트·횟수·RPE는 그 운동일 목표에 맞게.
- 각 종목의 sets, repMin~repMax, rpe, restSec는 목표에 맞게. 다관절 종목을 앞에 배치.
- incrementKg는 바벨 상체 2.5, 바벨 하체 5, 덤벨 1~2, 머신 5 정도를 기준으로 종목에 맞게.
- startWeightKg는 체중·알고 있는 무게로 목표 RPE에 맞을 만한 값을 보수적으로 추정하고, 근거가 없으면 0.
- ${profile.gym?.length ? "종목은 반드시 '다니는 헬스장에 있는 기구·머신' 목록에 있는 것으로만 고르세요(머신 이름은 목록의 이름 그대로). 목록에 덤벨·바벨·케틀벨·스미스머신이 있으면 그 기구로 하는 종목도 써도 됩니다." : '헬스장 기구 목록이 아직 없으니 흔한 머신 위주로 짜 주세요.'}`;
  return ask({ apiKey, schema: PROGRAM_SCHEMA, prompt, effort: 'high' });
}

export async function reviewTraining({ apiKey, profile, program, sessions, question, notes }) {
  const prog = program.days.map((d) => ({
    day: d.name, goal: GOALS[dayGoal(d, profile)].label, memo: d.memo || undefined,
    exercises: d.exercises.map((e) => ({
      id: e.id, name: e.name, equipment: EQUIPMENT[e.eq]?.label || e.eq, memo: e.memo || undefined, type: e.type, sets: e.sets, repMin: e.repMin, repMax: e.repMax,
      rpe: e.rpe, weight: e.weight, inc: e.inc, rest: e.rest, failStreak: e.failStreak || 0,
    })),
  }));
  const hist = sessions.slice(0, 16).map((s) => ({
    date: s.date.slice(0, 10), day: s.dayName, deload: !!s.deload, feeling: s.feeling || null,
    entries: s.entries.map((e) => ({
      id: e.exId, name: e.name,
      sets: e.sets.filter((x) => x.done && !x.warmup).map(setTxt).join(', '),
      decision: e.decision?.action,
    })),
  }));
  const prompt = `${profileText(profile)}

현재 프로그램(JSON):
${JSON.stringify(prog)}

최근 운동 기록(최신순, decision은 앱의 자동 증량 엔진 판단: up=증량, up2=두 단계 증량, more=같은 무게로 횟수 늘리기, hold=유지, down=감량):
${JSON.stringify(hist)}

세트 기록의 (쉬움/적당/힘듦)은 사용자가 고른 느낌입니다. 쉬움 = 몇 개든 더 가능(RPE 5 정도), 적당 = 쉬지 않고 한 번에 끝냄(RPE 7~10), 힘듦 = 중간에 쉬었다가 채움(그 횟수는 실패).
앱 엔진 규칙: 모든 세트에서 repMax를 쉬움·적당으로 채우면 증량, 범위 중간 이상을 모두 쉬움으로 하면 바로 증량, 절반 이상 세트가 힘듦(또는 repMin 미달)인 게 2회 연속이면 10% 감량.
이 기록을 검토해서, 엔진 판단에 더해 바꾸면 좋은 처방(무게·세트·횟수 범위·RPE·증량 단위·휴식)이 있으면 adjustments에 넣어 주세요.
exerciseId는 위 JSON의 id를 그대로 쓰세요.${notesText(notes)}${question ? `\n\n사용자 질문: ${question}` : ''}`;
  return ask({ apiKey, schema: REVIEW_SCHEMA, prompt, effort: 'medium' });
}

/**
 * 운동 시작 때: 오늘 고른 운동일의 종목마다 지난 기록을 보고 증량/유지를 판단
 * entries: [{ ex(프로그램 종목), history: [{date, sets:[{w,reps,rpe,done}], action}], engine: {weight, label, reason} }]
 */
export async function planToday({ apiKey, profile, day, entries, feeling, deload, notes }) {
  const today = new Date();
  const data = entries.map(({ ex, history, engine }) => ({
    id: ex.id, exercise: exInfo(ex), type: ex.type === 'isolation' ? '단관절' : '다관절',
    ...(ex._part ? { part: ex._part, goal: GOALS[ex._goal]?.label } : {}),
    prescription: `${ex.sets}세트 × ${ex.repMin}–${ex.repMax}회, 목표 RPE ${ex.rpe}, 증량 단위 ${ex.inc}kg`,
    failStreak: ex.failStreak || 0,
    ...(ex._lastSets ? { lastSets: ex._lastSets } : {}),
    engine: engine.weight == null ? '기록 없음(무게 찾기)' : `${engine.weight}kg, ${engine.label}${ex.estimated ? ' (AI 추정 시작 무게, 아직 해 본 적 없음)' : ''}`,
    history: history.slice(0, 4).map((h) => ({
      daysAgo: Math.round((today - new Date(h.date)) / 86400000),
      sets: h.sets.filter((x) => x.done && !x.warmup).map(setTxt).join(', '),
    })),
  }));
  const prompt = `${profileText(profile)}

오늘 운동: ${day.label || dayInfo(day, profile)}
오늘 컨디션: ${feeling || '말하지 않음'}${deload ? '\n이번 주는 디로드(세트 절반, RPE 6 정도로 가볍게) 중입니다.' : ''}

종목별 처방과 지난 기록(history는 최신순, daysAgo = 며칠 전):
${JSON.stringify(data)}

당신은 이 사람의 퍼스널 트레이너입니다. 종목마다 오늘 무게, 세트 수, 세트당 목표 횟수를 정하고 증량 여부를 판단해 주세요.
history가 없고 weight가 'AI 추정'인 종목은 그 추정 무게로 시작하되 첫 세트로 맞춰 보라고 reason에 쓰세요.
기준:
0. 세트 기록의 (쉬움/적당/힘듦)은 그 세트의 느낌입니다. 쉬움 = 몇 개든 더 할 수 있었음, 적당 = 쉽진 않았지만 쉬지 않고 한 번에 끝냄, 힘듦 = 중간에 쉬었다가 채움(연속으로는 실패). 느낌이 없는 세트는 적당으로 봅니다.
1. 지난번에 모든 세트에서 횟수 상한을 쉬움이나 적당으로 채웠으면 증량 단위만큼 증량. 모두 쉬움이었으면 두 단계까지 가능.
2. 힘듦이 있었으면 같은 무게·같은 횟수로 한 번 더. 절반 이상이 힘듦이면 횟수를 줄이거나 한 단계 낮춤.
3. 범위 안이고 적당이면 같은 무게로 세트당 1회 더(more_reps). 모두 쉬움이면 2회 더 또는 증량.
4. 절반 이상 세트가 힘듦(또는 하한 미달)인 게 두 번 연속이면 약 10% 감량.
5. 마지막 운동이 10일 이상 전이거나, 컨디션이 피곤하거나 아픈 곳이 있으면 증량하지 말고 유지 또는 5~10% 낮게. 아픈 곳이 있으면 그 부위 종목은 가볍게 하라고 하세요.
6. engine은 앱의 규칙 엔진 계산이니 참고하고, 다르게 판단하면 reason에 이유를 쓰세요.
7. 무게는 기구에서 실제로 맞출 수 있는 값으로: 핀 꽂는 머신·케이블은 그 종목의 증량 단위 배수(핀 한 칸 무게와 추가판이 적혀 있으면 '맞출 수 있는 무게' 중에서만), '원판 머신 · 한쪽 무게'는 한쪽 무게로 보통 2.5kg 단위, '원판 머신 · 양쪽 합계'는 합계로 보통 5kg 단위, 덤벨은 있는 무게(보통 1~2kg 단위). 메모에 '한 팔 기준' 등이 있으면 그 기준을 따르세요.
8. 머신은 한 단계 올릴 때 무게 차이가 비율로 큰 경우가 많습니다(예: 20kg에서 25kg). 그럴 땐 증량하면서 목표 횟수를 범위 하한 쪽으로 낮춰 주세요.
11. 세트 수는 지난번에 한 세트 수(lastSets, 없으면 처방 세트 수) 그대로가 기본입니다. 사용자가 '지난번 운동 그대로'를 골랐으니 시간이나 부위 개수 때문에 줄이지 마세요. 디로드이거나, 메모·컨디션에 아픈 곳·심한 피로가 있을 때처럼 분명한 이유가 있을 때만 바꾸고, 바꿨으면 reason에 왜 바꿨는지 꼭 쓰세요.
10. order: 오늘 할 순서를 정하세요. 운동일 목표, 큰 근육·다관절 먼저, 같은 근육을 쓰는 종목 배치, 오늘 컨디션을 고려해 자유롭게 바꿔도 됩니다. 모든 exerciseId를 한 번씩 넣으세요.
9. 웜업 세트는 앱이 작업 무게에 맞춰 자동으로 넣습니다. weightKg·sets·targetReps는 작업 세트만 정하세요. history도 작업 세트만 보여 줍니다.${notesText(notes)}`;
  return ask({ apiKey, schema: TODAY_SCHEMA, prompt, effort: 'low' });
}

const ARRANGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['note', 'order'],
  properties: {
    note: { type: 'string', description: '이 순서와 처방으로 정한 이유를 한두 문장으로' },
    order: {
      type: 'array',
      description: '입력된 종목 전부를 할 순서대로. 하나도 빼거나 더하지 말 것',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['exerciseId', 'reason', 'type', 'equipment', 'sets', 'repMin', 'repMax', 'rpe', 'restSec', 'incrementKg', 'startWeightKg', 'howTo'],
        properties: {
          exerciseId: { type: 'string', description: '입력 JSON의 id 그대로' },
          reason: { type: 'string', description: '이 자리에 둔 이유, 짧게' },
          type: { type: 'string', enum: ['compound', 'isolation'] },
          equipment: { type: 'string', enum: Object.keys(EQUIPMENT), description: '이름으로 판단. 해머 스트렝스 등 원판 끼우는 머신은 plate, 핀 꽂는 머신은 machine' },
          sets: { type: 'integer' },
          repMin: { type: 'integer' },
          repMax: { type: 'integer' },
          rpe: { type: 'number', description: '목표 RPE (6~10, 0.5 단위)' },
          restSec: { type: 'integer' },
          incrementKg: { type: 'number', description: '한 번 증량할 무게. 그 기구에서 실제로 올릴 수 있는 단위' },
          startWeightKg: { type: 'number', description: '시작 무게 추정(kg). 근거가 너무 없으면 0' },
          howTo: { type: 'string', description: '새 종목만: 첫날 무게 맞추는 법이나 자세 핵심 한 문장. 기존 종목은 빈 문자열' },
        },
      },
    },
  },
};

/**
 * 퍼스널 트레이너: 운동일의 종목 순서를 정하고, 새로 넣은 종목(isNew)은 처방(기구·세트·횟수·강도·휴식·증량 단위·시작 무게)까지 정함
 * historyByEx: { [exerciseId]: [{date, sets}] }
 */
export async function arrangeDay({ apiKey, profile, day, historyByEx = {} }) {
  const data = day.exercises.map((e) => ({
    id: e.id, name: e.name, memo: e.memo || undefined,
    isNew: !!e.pending,
    ...(e.pending && e.eqFixed ? { equipment: `${EQUIPMENT[e.eq]?.label || e.eq} (사용자가 정한 기구, 그대로 쓰세요)` } : {}),
    ...(e.pending ? {} : {
      equipment: EQUIPMENT[e.eq]?.label || e.eq, type: e.type === 'isolation' ? '단관절' : '다관절',
      prescription: `${e.sets}세트 × ${e.repMin}–${e.repMax}회, 목표 RPE ${e.rpe}, 휴식 ${e.rest}초, 증량 단위 ${e.inc}kg`,
      weight: e.weight == null ? null : `${e.weight}kg`,
      recent: (historyByEx[e.id] || []).slice(0, 2).map((h) => h.sets.filter((x) => x.done && !x.warmup).map(setTxt).join(', ')),
    }),
  }));
  const prompt = `${profileText(profile)}

당신은 이 사람의 퍼스널 트레이너입니다.
운동일: ${dayInfo(day, profile)}
이 날 할 종목(지금 적힌 순서, isNew=true는 방금 이름만 넣은 종목):
${JSON.stringify(data)}

1) 모든 종목을 한 번의 운동에서 할 가장 좋은 순서로 정해 주세요. 빼거나 더하지 말고 순서만.
- 운동일 목표의 핵심 종목(가장 무겁고 여러 관절을 쓰는 것)을 힘이 가장 많은 앞쪽에.
- 다관절 → 한 다리·한 팔 운동 → 단관절 순서가 기본.
- 같은 근육을 먼저 지치게 해서 뒤의 핵심 종목을 망치지 않게.
- 비슷한 동작이 여러 개면 방향을 섞어서 (예: 수직 당기기와 수평 당기기를 번갈아).
2) isNew=true인 종목은 이름을 보고 기구·종류를 판단하고, 운동일 목표와 수준에 맞게 세트·횟수 범위·목표 RPE·휴식·증량 단위·시작 무게를 정해 주세요.
- 시작 무게는 같은 날 다른 종목의 무게·기록, 알고 있는 무게, 체중, 수준을 근거로 보수적으로(목표보다 약간 가볍게) 추정. 정말 근거가 없으면 0.
- 이름에 '원 암'이 있으면 한 팔 기준 무게.
- 하루 전체 세트 수와 시간이 약 ${profile.minutes || 60}분 안에 끝나도록.
3) isNew=false인 종목은 처방 값을 입력 그대로 다시 적고(앱이 무시함) howTo는 빈 문자열.`;
  const out = await ask({ apiKey, schema: ARRANGE_SCHEMA, prompt, effort: 'medium' });
  // 빠지거나 중복·없는 id가 있어도 종목이 사라지지 않게 정리
  const ids = new Set(day.exercises.map((e) => e.id));
  const seen = new Set();
  const order = [];
  for (const o of out.order) if (ids.has(o.exerciseId) && !seen.has(o.exerciseId)) { seen.add(o.exerciseId); order.push(o); }
  for (const e of day.exercises) if (!seen.has(e.id)) order.push({ exerciseId: e.id, reason: '' });
  return { note: out.note, order };
}

/* ----- 새 프로그램 추천: 오늘 고른 부위로 헬스장 기구 목록에서 종목·순서·무게·횟수·휴식을 정함 ----- */
const RECOMMEND_SCHEMA = (partNames) => ({
  type: 'object',
  additionalProperties: false,
  required: ['note', 'exercises'],
  properties: {
    note: { type: 'string', description: '오늘 프로그램을 이렇게 짠 이유 한두 문장' },
    exercises: {
      type: 'array',
      description: '오늘 할 순서대로',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['existingId', 'name', 'part', 'type', 'equipment', 'verdict', 'weightKg', 'sets', 'targetReps', 'restSec', 'incrementKg', 'reason'],
        properties: {
          existingId: { type: 'string', description: '알고 있는 종목이면 그 id, 처음 하는 종목이면 빈 문자열' },
          name: { type: 'string', description: '헬스장 기구 목록의 이름 그대로 (프리웨이트는 "덤벨 루마니안 데드리프트"처럼 종목 이름)' },
          part: { type: 'string', enum: partNames },
          type: { type: 'string', enum: ['compound', 'isolation'] },
          equipment: { type: 'string', enum: Object.keys(EQUIPMENT), description: '해머 스트렝스 등 원판 끼우는 머신은 plate, 핀 꽂는 머신은 machine' },
          verdict: { type: 'string', enum: ['increase', 'same_again', 'more_reps', 'decrease', 'find_weight'] },
          weightKg: { type: 'number', description: '오늘 작업 세트 무게. 원판 머신 · 한쪽 무게는 한쪽, 양쪽 합계 기구는 합계. 처음이라 짐작이 안 되면 0' },
          sets: { type: 'integer' },
          targetReps: { type: 'integer', description: '세트마다 할 정확한 횟수' },
          restSec: { type: 'integer' },
          incrementKg: { type: 'number', description: '이 기구의 한 단계 증량 (원판 머신은 한쪽 2.5)' },
          reason: { type: 'string', description: '이 종목·무게·횟수로 정한 이유 한 문장' },
        },
      },
    },
  },
});

export async function recommendSession({ apiKey, profile, parts, pool, feeling, request, deload, notes }) {
  const prompt = `${profileText(profile)}

오늘 할 부위: ${parts.map((p) => `${p.name}(목표: ${p.goal}${p.memo ? `, ${p.memo}` : ''})`).join(', ')}
오늘 컨디션: ${feeling || '말하지 않음'}${deload ? '\n이번 주는 디로드(세트 절반, 가볍게) 중입니다.' : ''}${request ? `\n오늘 요청: ${request}` : ''}

이 사람이 해 본 종목(id, 지금 무게, 최근 기록 — 기록은 작업 세트만, 무게×횟수(느낌)):
${JSON.stringify(pool)}

오늘 운동 프로그램을 새로 짜 주세요. 당신은 이 사람의 퍼스널 트레이너입니다.
- 종목은 '다니는 헬스장에 있는 기구·머신' 목록과 해 본 종목 안에서만 고르세요. 목록에 덤벨·바벨·케틀벨·스미스머신이 있으면 그 기구로 하는 종목도 됩니다.
- 부위마다 목표에 맞게: 근력은 다관절 위주로 횟수 낮게(5~8), 근비대는 8~12회(레터럴 레이즈·리어 델트처럼 작은 근육 단관절은 10~15회). 부위마다 다관절을 먼저.
- 1회 운동 시간(약 ${profile.minutes || 60}분) 안에 끝나도록: 부위 1개면 4~6종목, 2개면 부위당 3~4종목, 3개 이상이면 부위당 2~3종목.
- 해 본 종목이면 existingId에 그 id를 넣고, 기록과 느낌을 보고 무게·횟수를 정하세요(적당으로 다 채웠으면 횟수 +1 또는 증량, 힘듦이 많았으면 유지·감량).
- 처음 하는 종목은 existingId를 빈 문자열로, weightKg는 체중·비슷한 종목 기록으로 보수적으로 추정(모르면 0), verdict는 find_weight.
- 배열 순서가 오늘 할 순서입니다. 같은 근육을 연달아 지치게 하지 않게, 큰 근육·다관절 먼저.
- targetReps는 정확한 숫자, restSec는 종목에 맞게.${notesText(notes)}`;
  return ask({ apiKey, schema: RECOMMEND_SCHEMA(parts.map((p) => p.name)), prompt, effort: 'medium' });
}

/* ----- 머신을 누가 쓰고 있을 때: 같은 근육을 쓰는 다른 종목 2~3개 ----- */
export async function suggestSwap({ apiKey, profile, part, current, today, pool, feeling, notes }) {
  const base = RECOMMEND_SCHEMA([part.name]).properties.exercises.items;
  const schema = {
    type: 'object', additionalProperties: false, required: ['options'],
    properties: { options: { type: 'array', description: '추천 순서대로 2~3개', items: base } },
  };
  const prompt = `${profileText(profile)}

지금 운동 중인데 '${current.name}'(${current.equipment}, 오늘 처방 ${current.weight ?? '?'}kg × ${current.reps}회 × ${current.sets}세트, 부위 ${part.name}·${part.goal}) 기구를 다른 사람이 쓰고 있어요.
오늘 이미 하거나 할 종목(이건 빼고): ${today.join(', ')}
오늘 컨디션: ${feeling || '말하지 않음'}

이 사람이 해 본 종목(id, 지금 무게, 최근 기록):
${JSON.stringify(pool)}

같은 근육을 비슷하게 쓰는 대신할 종목을 2~3개 추천해 주세요.
- '다니는 헬스장에 있는 기구·머신' 목록과 해 본 종목 안에서만. 목록에 덤벨·바벨·케틀벨·스미스머신이 있으면 그것도 됩니다.
- 해 본 종목이면 existingId에 그 id, 기록을 보고 무게·횟수를. 처음이면 existingId는 빈 문자열, 무게는 보수적으로(모르면 0), verdict는 find_weight.
- 세트·횟수·휴식은 원래 종목 처방과 비슷하게. reason에 왜 대신하기 좋은지 한 문장.${notesText(notes)}`;
  return ask({ apiKey, schema, prompt, effort: 'low' });
}
