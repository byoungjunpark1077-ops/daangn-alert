import {
  GOALS, LEVELS, LIBRARY, EQUIPMENT, SPLITS, guessExercise, FEEL, feelToRpe, feelOf, effortTxt, uid, roundTo, makeExercise, templateProgram, dayGoal,
  decide, suggestReps, deloadPlan, deloadDue, e1rm, sessionVolume, workSets, warmupLevels, warmupSets, snapWeight, floorWeight, stackTxt, adjustNext, regionOf,
} from './engine.js';
import { PAST } from './my-history.js';
import { generateProgram, reviewTraining, planToday, arrangeDay, recommendSession, suggestSwap } from './ai.js';

/* ---------- 저장소 ---------- */
const K = 'wk.';
const load = (k, d) => { try { const v = localStorage.getItem(K + k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(K + k, JSON.stringify(v));

const S = {
  profile: load('profile', null),
  program: load('program', null),
  sessions: load('sessions', []), // 최신순
  state: { removedNames: ['덤벨레터럴레이즈'], sessionsSinceDeload: 0, deloadLeft: 0, current: null, lastReview: null, draftProgram: null, selectedDayId: null, aiAuto: true, feeling: '', warmups: true, pastImported: false, ...load('state', {}) },
  apiKey: localStorage.getItem(K + 'apikey') || '',
  tab: 'today',
  busy: null,
  histEx: null,
};
const persist = () => { save('profile', S.profile); save('program', S.program); save('sessions', S.sessions); save('state', S.state); };

/* ---------- 도우미 ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kg = (w) => (w == null || w === '' ? '—' : `${+Number(w).toFixed(2)}kg`);
const restTxt = (s) => (s >= 60 ? `${Math.floor(s / 60)}분${s % 60 ? ` ${s % 60}초` : ''}` : `${s}초`);
const dateTxt = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`; };
const daysAgo = (iso) => { const n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400000); return n <= 0 ? '오늘' : n === 1 ? '어제' : `${n}일 전`; };
const eqLabel = (eq) => EQUIPMENT[eq]?.label || '기타';
const feelShort = (x) => { const f = feelOf(x); return f ? ` ${FEEL[f].label}` : ''; };
const setsTxt = (sets) => sets.filter((x) => x.done && !x.warmup).map((x) => `${+x.w}×${x.reps}${feelShort(x)}`).join(', ');
const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Math.min(hi, Math.max(lo, Number(v))) : d);

// 판단 표시 (엔진 action / AI verdict 공통)
const V = {
  up: { icon: '▲', label: '증량', cls: 'up' },
  up2: { icon: '▲▲', label: '크게 증량', cls: 'up' },
  more: { icon: '＋', label: '같은 무게 · 횟수 늘리기', cls: 'more' },
  hold: { icon: '↻', label: '같은 무게 한 번 더', cls: 'hold' },
  down: { icon: '▼', label: '감량', cls: 'down' },
  find: { icon: '?', label: '무게 찾기', cls: 'find' },
  skip: { icon: '·', label: '기록 없음', cls: 'hold' },
};
const AI_V = { increase: 'up', same_again: 'hold', more_reps: 'more', decrease: 'down', find_weight: 'find' };
const RPES = [6, 7, 8, 9, 10]; // 목표 강도 선택지 (화면에는 말로만 보임)
const FEELINGS = ['좋음', '보통', '피곤함', '아픈 곳 있음'];

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg; document.body.append(t);
  setTimeout(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2600);
}

function modal(html, onMount) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-back';
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.append(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  onMount?.(wrap.firstElementChild, close);
  return close;
}

/* ---------- 기록 조회 ---------- */
function historyFor(exId) {
  const out = [];
  for (const s of S.sessions) {
    const e = s.entries.find((x) => x.exId === exId);
    if (e && e.sets.some((x) => x.done && !x.warmup)) out.push({ date: s.date, sets: e.sets, action: e.decision?.action, reason: e.decision?.reason, nextReps: e.decision?.nextReps, deload: s.deload });
  }
  return out;
}
/* ----- 운동 메모: 운동 중·후에 적고, AI가 다음 운동 때 읽음 ----- */
const noteAgo = (t) => { const d = Math.round((Date.now() - new Date(t)) / 86400000); return d <= 0 ? '오늘' : d === 1 ? '어제' : `${d}일 전`; };
function allNotes({ withCurrent = false } = {}) {
  const list = withCurrent && S.state.current ? [S.state.current, ...S.sessions] : S.sessions;
  const out = [];
  // 나이는 그 운동을 한 날 기준 (지난 기록에 나중에 단 메모도)
  for (const s of list) for (const n of s.notes || []) out.push({ ...n, at: s.finishedAt || s.date || n.t, day: s.dayName, dayIds: s.dayIds || [s.dayId] });
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.t < b.t ? 1 : -1));
}
// AI에 보낼 최근 메모 (60일 안, 최대 15개)
function notesForAi(opts) {
  return allNotes(opts).filter((n) => Date.now() - new Date(n.at) < 60 * 86400000).slice(0, 15)
    .map((n) => `${noteAgo(n.at)} ${n.day}${n.exName ? ` · ${n.exName}` : ''}: ${n.text}`);
}
function noteModal(title, sub, onSave) {
  modal(`<h2>📝 ${esc(title)}</h2><p class="muted small">${esc(sub)}</p>
    <textarea id="note-text" rows="4" placeholder="예: 왼쪽 어깨가 좀 찝혔음 / 시트 4번이 편함 / 마지막 세트 너무 쉬웠음, 다음엔 올려도 될 듯"></textarea>
    <div class="btns"><button class="btn" data-close>취소</button><button class="btn primary" id="note-save">저장</button></div>`, (m, close) => {
    const ta = m.querySelector('#note-text'); ta.focus();
    m.querySelector('#note-save').onclick = () => { const text = ta.value.trim(); if (!text) return close(); onSave(text); close(); toast('메모를 저장했어요. 다음 운동 때 AI가 참고해요'); };
  });
}
const noteLines = (notes, del) => notes.map((n) => `<div class="note-line">📝 ${n.exName && del !== 'ex' ? `<b>${esc(n.exName)}</b> ` : ''}${esc(n.text)}${del ? `<button class="x" data-act="note-del" data-nid="${n.id}" aria-label="메모 삭제">✕</button>` : ''}</div>`).join('');

// 새 종목 넣을 때 기구 고르기 (자동 = 이름으로 짐작)
const eqSelect = (id) => `<label>기구<select id="${id}"><option value="">자동 (이름으로 짐작)</option>${Object.entries(EQUIPMENT).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select></label>`;
function withEq(g, eq) {
  // 다시 넣는 종목은 '뺀 종목' 목록에서 지움
  S.state.removedNames = (S.state.removedNames || []).filter((x) => x !== normName(g.name));
  return eq && EQUIPMENT[eq] ? { ...g, eq, inc: EQUIPMENT[eq].step, eqFixed: true } : g;
}

/* ----- 다른 앱에 적어 둔 지난 기록 가져오기 (my-history.js) ----- */
const normName = (n) => String(n || '').replace(/\(.*?\)/g, '').replace(/[\s+·/]/g, '').toLowerCase();
const coreName = (n) => normName(n).replace(/^해머스트렝스|^해머/, '');
const pastLeft = () => PAST.filter((p) => !S.sessions.some((s) => s.id === p.id));
function pastBanner() {
  if (S.state.pastImported || !S.program || !pastLeft().length) return '';
  return `<div class="notice">지난 운동 기록 ${pastLeft().length}회(${PAST.map((p) => `${new Date(p.date).getMonth() + 1}/${new Date(p.date).getDate()} ${p.day}`).join(', ')})를 가져올 수 있어요. 가져오면 그 기록으로 다음 무게를 정해요.
    <div class="btns"><button class="btn small primary" data-act="import-past">지난 기록 가져오기</button></div></div>`;
}
function matchDay(p) {
  const n = normName(p.day);
  if (!S.program.days.length) return null;
  const byName = S.program.days.find((d) => normName(d.name) === n) || S.program.days.find((d) => normName(d.name).includes(n) || n.includes(normName(d.name)));
  if (byName) return byName;
  let best = null, hits = 0;
  for (const d of S.program.days) {
    const h = p.entries.filter(([name]) => d.exercises.some((x) => coreName(x.name) === coreName(name))).length;
    if (h > hits) { hits = h; best = d; }
  }
  return best;
}
function importPast(manual) {
  if (!S.program) return;
  const todo = pastLeft().sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!todo.length) { S.state.pastImported = true; persist(); render(); if (manual) toast('이미 가져온 기록이에요'); return; }
  const added = []; const newDays = []; let n = 0;
  for (const p of todo) {
    let day = matchDay(p); const dayIds = [];
    if (!day) { // 맞는 부위가 없으면 새로 만듦
      day = { id: uid(), name: p.day, goal: /하체/.test(p.day) ? 'strength' : 'hypertrophy', memo: '', exercises: [] };
      S.program.days.push(day);
    }
    const date = new Date(p.date).toISOString();
    const goal = dayGoal(day, S.profile);
    const entries = [];
    for (const [name, raw, memo] of p.entries) {
      let ex = allExercises().find((x) => normName(x.name) === normName(name)) || allExercises().find((x) => coreName(x.name) === coreName(name));
      if (!ex && (S.state.removedNames || []).includes(normName(name))) {
        // 뺀 종목: 기록에만 남기고 프로그램에는 다시 넣지 않음
        entries.push({ exId: `removed:${normName(name)}`, name, eq: guessExercise(name).eq, memo: '', plan: {}, sets: raw.map(([w, r, f]) => ({ w: w ?? 0, reps: r, rpe: null, feel: '', done: true, ...(f === 'w' ? { warmup: true } : {}) })) });
        continue;
      }
      if (!ex) {
        const g = guessExercise(name);
        const home = dayByRegion(regionOf(g)) || day;
        // 같은 부위의 같은 종류 종목 처방(세트·횟수 범위·강도·휴식)을 따름
        const sib = home.exercises.find((x) => x.type === g.type);
        const like = sib ? { sets: sib.sets, repMin: sib.repMin, repMax: sib.repMax, rpe: sib.rpe, rest: sib.rest } : {};
        ex = makeExercise(g, S.profile, { ...like, memo: memo || (/원암/.test(name.replace(/\s/g, '')) ? '한 팔 기준' : '') }, dayGoal(home, S.profile));
        home.exercises.push(ex); added.push(ex.name);
        if (!newDays.includes(home.id)) newDays.push(home.id);
      }
      const sets = raw.map(([w, r, f]) => ({ w: w ?? 0, reps: r, rpe: null, feel: '', done: true, ...(f === 'w' ? { warmup: true } : {}) }));
      const noWeight = raw.every(([w, , f]) => f === 'w' || w == null);
      const d = noWeight
        ? { action: 'skip', nextWeight: ex.weight, failStreak: ex.failStreak || 0, reason: '무게를 안 적은 기록이라 정해 둔 무게로 시작해요.' }
        : decide(ex, sets);
      // 이 앱에서 더 최근에 한 기록이 있으면 그 무게를 그대로 둠
      const newer = S.sessions.some((s) => s.date > date && s.entries.some((e) => e.exId === ex.id && workSets(e.sets).length));
      // 예전 루틴대로 한 기록이라 실패 누적은 세지 않음
      if (!newer && d.action !== 'skip') { ex.weight = d.nextWeight; ex.failStreak = 0; ex.estimated = false; ex.pending = false; }
      const exDay = dayOfEx(ex.id); if (exDay && !dayIds.includes(exDay.id)) dayIds.push(exDay.id);
      entries.push({
        exId: ex.id, name: ex.name, eq: ex.eq, memo: ex.memo || '',
        plan: { sets: ex.sets, repMin: ex.repMin, repMax: ex.repMax, rpe: ex.rpe, weight: null, rest: ex.rest, inc: ex.inc },
        decision: d, sets,
      });
    }
    S.sessions.push({ id: p.id, date, finishedAt: date, dayIds: dayIds.length ? dayIds : [day.id], dayId: dayIds[0] || day.id, dayName: p.day, dayGoal: goal, deload: false, feeling: '', imported: true, entries });
    n++;
  }
  S.sessions.sort((a, b) => (a.date < b.date ? 1 : -1));
  S.state.sessionsSinceDeload = (S.state.sessionsSinceDeload || 0) + n;
  S.state.pastImported = true; S.state.selectedDayId = null;
  persist(); render();
  toast(`지난 기록 ${n}회를 가져왔어요${added.length ? ` · 새 종목 ${added.length}개 추가` : ''}`);
  // 새 종목이 들어간 운동일은 AI 트레이너가 순서를 다시 정함
  if (S.apiKey && newDays.length) (async () => { for (const id of newDays) await reorderDay(id); })();
}

// 그 부위를 마지막으로 한 날: 그 부위 종목을 한 기록 중 가장 최근
function lastDoneFor(dayId) {
  const d = findDay(dayId); const ids = new Set((d?.exercises || []).map((x) => x.id));
  return S.sessions.find((s) => (s.dayIds || [s.dayId]).includes(dayId) || s.entries.some((e) => ids.has(e.exId) && e.sets.some((x) => x.done)))?.date || null;
}
const findDay = (id) => S.program.days.find((d) => d.id === id);

// 오늘 고를 운동일: 직접 고른 게 있으면 그것, 아니면 가장 오래 안 한 운동일
function selectedDay() {
  const d = findDay(S.state.selectedDayId);
  if (d) return d;
  let best = S.program.days[0], bestT = Infinity;
  for (const day of S.program.days) {
    const t = lastDoneFor(day.id); const v = t ? new Date(t).getTime() : -Infinity;
    if (v < bestT) { bestT = v; best = day; }
  }
  return best;
}

// 규칙 엔진의 오늘 판단 (지난번 운동 끝날 때 정해 둔 것)
function engineVerdict(ex) {
  if (ex.pending) return { key: 'find', weight: null, reason: 'AI 트레이너가 처방을 정하고 있어요.' };
  if (ex.estimated && ex.weight != null && !historyFor(ex.id).length) return { key: 'find', weight: ex.weight, reason: `AI가 추정한 시작 무게예요. 첫 세트 ${ex.repMin}회를 해 보고 '쉬움·적당·힘듦'을 누르면 다음 세트부터 맞춰 드려요.${ex.tip ? ` ${ex.tip}` : ''}` };
  if (ex.weight == null) return { key: 'find', weight: null, reason: `처음 하는 종목이에요. ${ex.repMin}회를 ${effortTxt(ex.rpe)} 할 수 있을 것 같은 무게를 적고 시작하세요. 느낌을 누르면 다음 세트부터 맞춰 드려요.` };
  const last = historyFor(ex.id)[0];
  if (!last || !last.action || last.action === 'skip') return { key: 'hold', weight: ex.weight, reason: '정해 둔 무게로 시작해요.' };
  return { key: last.action, weight: ex.weight, reason: last.reason || '' };
}

// 오늘 세트마다 할 정확한 횟수: 지난번 끝날 때 정해 둔 횟수 → 없으면 지난 기록 +1 → 없으면 최소 횟수
function plannedReps(ex, deload) {
  if (ex.weight == null) return Array(ex.sets).fill(ex.repMin);
  const last = historyFor(ex.id)[0];
  if (!deload && last?.nextReps) return Array(ex.sets).fill(last.nextReps);
  return suggestReps(ex, last?.sets);
}

/* ---------- 렌더 ---------- */
const app = $('#app');

// 다시 그리기 전에 입력 중인 세트 값을 저장 (AI 답이 도착해 화면이 바뀌어도 입력이 사라지지 않게)
function flushInputs() {
  const cur = S.state.current; if (!cur) return;
  document.querySelectorAll('[data-ei] [data-si] [data-f]').forEach((el) => {
    const ei = Number(el.closest('[data-ei]').dataset.ei), si = Number(el.closest('[data-si]').dataset.si);
    const s = cur.entries[ei]?.sets[si]; if (s) s[el.dataset.f] = el.value;
  });
}

function render() {
  // 입력값은 칠 때마다 저장되므로(아래 input 이벤트) 여기서 화면 값을 다시 읽지 않음 — 읽으면 AI·자동 조정 값이 덮임
  if (!S.profile) return renderOnboarding();
  if (!S.program) return renderStartChoice();
  const tabs = [['today', '오늘', '🏋️'], ['program', '프로그램', '📋'], ['history', '기록', '📈'], ['coach', 'AI 트레이너', '✨'], ['settings', '설정', '⚙️']];
  app.innerHTML = `
    <div class="screen">${({ today: viewToday, program: viewProgram, history: viewHistory, coach: viewCoach, settings: viewSettings })[S.tab]()}</div>
    <nav class="tabs">${tabs.map(([id, label, ic]) => `<button data-tab="${id}" class="${S.tab === id ? 'on' : ''}"><span>${ic}</span>${label}</button>`).join('')}</nav>`;
  afterRender();
}

/* ----- 처음 설정 ----- */
function profileForm(p = {}) {
  const opt = (obj, name, cur) => Object.entries(obj).map(([k, v]) =>
    `<label class="pick"><input type="radio" name="${name}" value="${k}" ${cur === k ? 'checked' : ''} required><b>${v.label}</b><small>${v.desc}</small></label>`).join('');
  return `
    <fieldset><legend>기본 운동 목적 <small class="muted">(운동일마다 따로 바꿀 수 있어요)</small></legend><div class="picks">${opt(GOALS, 'goal', p.goal || 'hypertrophy')}</div></fieldset>
    <fieldset><legend>운동 수준</legend><div class="picks">${opt(LEVELS, 'level', p.level || 'beginner')}</div></fieldset>
    <div class="row2">
      <label>주당 운동 횟수<select name="days">${[2, 3, 4, 5, 6].map((n) => `<option ${Number(p.days || 3) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>1회 운동 시간(분)<input name="minutes" type="number" inputmode="numeric" min="20" max="180" value="${esc(p.minutes || 60)}"></label>
    </div>
    <div class="row2">
      <label>체중(kg, 선택)<input name="bodyweight" type="number" inputmode="decimal" step="0.1" value="${esc(p.bodyweight || '')}"></label>
      <label>성별(선택)<select name="sex"><option value="">선택 안 함</option>${['남성', '여성'].map((s) => `<option ${p.sex === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    </div>
    <label>알고 있는 무게 (선택 · 비워 둬도 돼요)<input name="lifts" placeholder="예: 레그 프레스 80kg×12, 해머 벤치 35kg×10" value="${esc(p.lifts || '')}">
      <small class="muted">요즘 하는 종목을 '이름 무게×횟수'로 몇 개만 적어 주세요. AI가 새 프로그램을 짤 때 시작 무게를 정하는 데만 써요.</small></label>
    <label>부상·장비·선호(선택)<textarea name="notes" rows="2" placeholder="예: 왼쪽 무릎이 가끔 아파요">${esc(p.notes || '')}</textarea></label>`;
}
const readProfile = (form) => {
  const f = new FormData(form);
  return {
    goal: f.get('goal'), level: f.get('level'), days: Number(f.get('days')), minutes: Number(f.get('minutes')) || 60,
    bodyweight: Number(f.get('bodyweight')) || null, sex: f.get('sex') || '', lifts: f.get('lifts').trim(), notes: f.get('notes').trim(),
  };
};

function renderOnboarding() {
  app.innerHTML = `<div class="screen onboarding">
    <h1>운동 목적에 맞춘<br>증량 코치</h1>
    <p class="lead">지난 기록을 보고 오늘 <b>무게를 올릴지, 같은 무게로 한 번 더 할지</b> 정해 드려요. 기록할수록 정확해집니다.</p>
    <section class="card move-in"><h3>📲 다른 폰에서 쓰던 기록이 있나요?</h3>
      <p class="muted small">예전 폰 앱의 설정 탭 → 백업에서 <b>공유하기</b>나 <b>복사하기</b>로 보낸 걸 여기서 불러오면 프로그램·기록·메모가 그대로 옮겨져요.</p>
      <div class="btns"><button class="btn" data-act="paste-backup">붙여넣어 불러오기</button><label class="btn">파일 불러오기<input type="file" id="import" hidden style="display:none"></label></div></section>
    <form id="profile-form" class="card">${profileForm()}<button class="btn primary big">다음</button></form>
  </div>`;
  $('#profile-form').onsubmit = (e) => { e.preventDefault(); S.profile = readProfile(e.target); persist(); render(); };
  bindImport();
}

/* ----- 백업: 폰 바꿀 때 옮기기 (API 키는 안 들어감) ----- */
const backupText = () => JSON.stringify({ app: 'workout-coach', v: 2, exportedAt: new Date().toISOString(), profile: S.profile, program: S.program, sessions: S.sessions, state: { ...S.state, current: null, flow: null } });
function applyBackup(text) {
  let d;
  try { d = JSON.parse(String(text).trim().replace(/^[^{]*/, '').replace(/[^}]*$/, '')); } catch { d = null; }
  if (!d || d.app !== 'workout-coach' || !d.profile) return toast('백업 내용이 아니에요. 전부 복사했는지 확인해 주세요'), false;
  if (S.profile && !confirm(`지금 데이터를 백업 내용(기록 ${d.sessions?.length || 0}회)으로 바꿀까요?`)) return false;
  Object.assign(S, { profile: d.profile, program: d.program, sessions: d.sessions || [], state: { ...S.state, ...d.state, current: null, flow: null } });
  S.tab = 'today'; persist(); render(); toast(`불러왔어요 · 기록 ${S.sessions.length}회${S.apiKey ? '' : ' · AI 키는 설정 탭에서 다시 넣어 주세요'}`);
  return true;
}
function bindImport() {
  const imp = $('#import'); if (!imp) return;
  imp.onchange = async () => { const f = imp.files[0]; if (f) applyBackup(await f.text()); imp.value = ''; };
}
function pasteBackup() {
  modal(`<h2>붙여넣어 불러오기</h2>
    <p class="muted small">예전 폰에서 <b>복사하기</b>를 누르고 카톡 '나와의 채팅' 등으로 보낸 글을 길게 눌러 전체 복사한 뒤 아래에 붙여넣으세요.</p>
    <textarea id="paste-text" rows="6" placeholder='{"app":"workout-coach", ...'></textarea>
    <div class="btns"><button class="btn" data-close>취소</button><button class="btn primary" id="paste-ok">불러오기</button></div>`, (m, close) => {
    m.querySelector('#paste-ok').onclick = () => { if (applyBackup(m.querySelector('#paste-text').value)) close(); };
  });
}
async function shareBackup() {
  const name = `운동기록-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([backupText()], name, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: '운동 코치 백업' }); return; }
  } catch (err) { if (err?.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function copyBackup() {
  const t = backupText();
  try { await navigator.clipboard.writeText(t); toast('복사했어요. 카톡 나와의 채팅 등에 붙여넣어 새 폰으로 보내세요'); }
  catch { modal(`<h2>복사하기</h2><p class="muted small">아래 글을 길게 눌러 전체 선택 → 복사하세요.</p><textarea rows="8" readonly>${esc(t)}</textarea><div class="btns"><button class="btn" data-close>닫기</button></div>`, (m) => m.querySelector('textarea').select()); }
}

function renderStartChoice() {
  app.innerHTML = `<div class="screen onboarding">
    <h1>분할 고르기</h1>
    <p class="lead">고른 뒤에도 운동일 이름·목표·종목·기구를 언제든 바꿀 수 있어요.</p>
    ${SPLITS.map((sp) => `<button class="card choice as-btn block" data-split="${sp.id}">
      <h3>${esc(sp.label)}</h3><p>${esc(sp.desc)}</p>
      <ul class="small">${sp.days.map((d) => `<li><b>${esc(d.name)}</b> · ${GOALS[d.goal].label}</li>`).join('')}</ul></button>`).join('')}
    <button class="card choice as-btn block" data-split="">
      <h3>추천 분할 (주 ${S.profile.days}회)</h3><p>모든 운동일을 기본 목적(${GOALS[S.profile.goal].label})으로 시작해요.</p></button>
    <div class="card choice">
      <h3>✨ AI가 처음부터 짜기</h3>
      <p>부상, 장비, 선호를 반영해 Claude가 종목과 시작 무게까지 정해 줘요. Anthropic API 키가 필요합니다.</p>
      <label>API 키<input id="start-key" type="password" autocomplete="off" placeholder="sk-ant-..." value="${esc(S.apiKey)}"></label>
      <label>요청(선택)<textarea id="start-req" rows="2" placeholder="예: 하체는 근력, 상체는 근비대로 주 3회"></textarea></label>
      <button class="btn big" id="use-ai">AI로 프로그램 짜기</button>
      <p class="muted small" id="ai-status"></p>
    </div>
    <button class="btn link" id="back-profile">← 목표 다시 고르기</button>
  </div>`;
  app.querySelectorAll('[data-split]').forEach((b) => b.onclick = () => {
    S.program = templateProgram(S.profile, b.dataset.split || null); S.tab = 'today'; S.state.migHalfRear = true;
    addToGym(S.program.days.flatMap((d) => d.exercises.map((x) => x.name))); persist(); render();
    if (b.dataset.split === 'my-machine' && !S.state.pastImported) importPast(false);
  });
  $('#back-profile').onclick = () => { S.profile = null; render(); };
  $('#use-ai').onclick = async () => {
    const key = $('#start-key').value.trim();
    if (!key) return toast('API 키를 넣어 주세요');
    setApiKey(key);
    const btn = $('#use-ai'); btn.disabled = true; btn.textContent = 'AI가 프로그램을 짜는 중… (최대 1~2분)';
    $('#ai-status').textContent = '';
    try {
      const out = await generateProgram({ apiKey: key, profile: S.profile, request: $('#start-req').value.trim() });
      S.program = programFromAi(out); S.tab = 'program'; persist(); render();
      toast('AI 프로그램이 준비됐어요');
    } catch (err) {
      $('#ai-status').textContent = err.message; btn.disabled = false; btn.textContent = 'AI로 프로그램 짜기';
    }
  };
}

function setApiKey(k) { S.apiKey = k; if (k) localStorage.setItem(K + 'apikey', k); else localStorage.removeItem(K + 'apikey'); }

function programFromAi(out, prev) {
  // 이전 프로그램에 같은 이름 종목이 있으면 지금 무게·기구·메모를 이어받음
  const known = new Map();
  for (const d of prev?.days || []) for (const e of d.exercises) known.set(e.name.replace(/\s/g, ''), e);
  const prevDay = new Map((prev?.days || []).map((d) => [d.name, d]));
  return {
    id: uid(), name: out.name, notes: out.notes, source: 'ai', createdAt: new Date().toISOString(),
    days: out.days.map((d) => {
      const goal = GOALS[d.goal] ? d.goal : S.profile.goal;
      return {
        id: prevDay.get(d.name)?.id || uid(), name: d.name, goal, memo: prevDay.get(d.name)?.memo || '',
        exercises: d.exercises.map((x) => {
          const old = known.get(x.name.replace(/\s/g, ''));
          const repMin = clamp(x.repMin, 1, 50, 8);
          const inc = clamp(x.incrementKg, 0.5, 20, 2.5);
          const start = old?.weight ?? (x.startWeightKg > 0 ? roundTo(x.startWeightKg, inc) : null);
          return makeExercise({ name: x.name, type: x.type, eq: x.equipment, inc }, S.profile, {
            ...(old ? { id: old.id, eq: old.eq, memo: old.memo, failStreak: old.failStreak || 0 } : {}),
            sets: clamp(x.sets, 1, 10, 3), repMin, repMax: Math.max(repMin, clamp(x.repMax, 1, 60, repMin + 4)),
            rpe: roundTo(clamp(x.rpe, 5, 10, 8), 0.5), rest: clamp(x.restSec, 20, 600, 90), inc, weight: start,
          }, goal);
        }),
      };
    }),
  };
}

/* ----- 판단 기준 ----- */
function showCriteria() {
  modal(`<h2>증량·변경 기준</h2>
    <h4>1. 시작 처방: 운동일 목표</h4>
    <table class="tbl"><thead><tr><th>목표</th><th>다관절</th><th>단관절</th></tr></thead><tbody>
    ${Object.values(GOALS).map((g) => `<tr><td>${g.label}</td><td>${g.compound.sets}×${g.compound.repMin}–${g.compound.repMax}<br><small>${effortTxt(g.compound.rpe)}</small></td><td>${g.isolation.sets}×${g.isolation.repMin}–${g.isolation.repMax}<br><small>${effortTxt(g.isolation.rpe)}</small></td></tr>`).join('')}
    </tbody></table>
    <p class="small muted">'1~2회 남기고' = 세트가 끝났을 때 한두 번은 더 할 수 있을 만큼. 초급은 세트를 하나 줄이고 조금 더 여유 있게 해요.</p>
    <h4>세트 느낌</h4>
    <ul class="crit">${Object.values(FEEL).map((f) => `<li><b>${f.label}</b> ${f.hint}</li>`).join('')}</ul>
    <h4>2. 매 운동 끝: 규칙 엔진 (인터넷 없이)</h4>
    <ul class="crit">
      <li><b class="c-up">▲ 증량</b> 모든 세트에서 횟수 <b>상한</b>을 '쉬움'이나 '적당'으로 채움 → 증량 단위만큼 (모두 '쉬움'이면 두 단계)</li>
      <li><b>↻ 같은 무게 한 번 더</b> 상한은 채웠지만 '힘듦'인 세트가 있었음 / 하한을 못 채운 세트가 절반 이상(첫 번째)</li>
      <li><b class="c-more">＋ 횟수 늘리기</b> 범위 안 → 같은 무게로 세트당 1회 더</li>
      <li><b class="c-down">▼ 감량</b> 하한 미달이 <b>두 번 연속</b> → 약 10% 내림</li>
      <li><b>디로드</b> 초급 8주·중급 6주·고급 5주마다 세트 절반, 가볍게</li>
    </ul>
    <h4>3. 운동 시작: ✨ AI 확인 (API 키가 있을 때)</h4>
    <p class="small">AI는 위 규칙과 함께 엔진이 못 보는 것을 봐요. 오늘 컨디션, 마지막 운동이 며칠 전인지, 최근 4번의 세트 느낌 흐름, 운동일 목표·메모, 기구와 메모예요. 예를 들어 10일 넘게 쉬었거나 피곤하면 증량하지 않고 유지하거나 5~10% 낮춰요. 엔진과 다르게 판단하면 그 이유를 적어 줘요. 화면에는 둘 다 보이고, 무게는 언제든 직접 바꿀 수 있어요.</p>
    <div class="btns"><button class="btn primary" data-close>닫기</button></div>`);
}

/* ----- 오늘 ----- */
function verdictBlock(key, weight, reps, reason, tag, sets) {
  const v = V[key] || V.hold;
  return `<div class="verdict ${v.cls}"><div class="v-head"><span class="badge">${tag ? `${tag} ` : ''}${v.icon} ${v.label}</span>
    <span class="next">${key === 'find' && !weight ? '무게 찾기' : `${kg(weight)}${reps ? ` × ${reps}회` : ''}${sets ? ` × ${sets}세트` : ''}`}</span></div>
    ${reason ? `<p>${esc(reason)}</p>` : ''}</div>`;
}

/* ---------- 오늘: 시작 → 부위 고르기 → 지난번 그대로 / 새로 추천 → 프로그램 받기 → 운동 ---------- */
const PART_NAMES = { lower: '하체', back: '등', chest: '가슴', shoulder: '어깨', biceps: '이두', triceps: '삼두' };
const allExercises = () => [...S.program.days.flatMap((d) => d.exercises), ...(S.program.extra || [])];
const findEx = (id) => allExercises().find((x) => x.id === id) || null;
const dayOfEx = (id) => S.program.days.find((d) => d.exercises.some((x) => x.id === id)) || null;
const dayByRegion = (r) => S.program.days.find((d) => normName(d.name) === normName(PART_NAMES[r] || '@'));
const flow = () => S.state.flow;
const setFlow = (f) => { S.state.flow = f; persist(); render(); window.scrollTo(0, 0); };

function viewToday() {
  const cur = S.state.current;
  if (cur) return viewSession(cur);
  const f = flow();
  if (f?.step === 'parts') return viewParts(f);
  if (f?.step === 'mode') return viewMode(f);
  if (f?.step === 'plan') return viewPlan(f);
  const deload = S.state.deloadLeft > 0;
  const due = !deload && deloadDue(S.state, S.profile);
  const last = S.sessions[0];
  return `
    <header class="top"><div><small>${dateTxt(new Date().toISOString())}</small><h2>오늘 운동</h2></div>
      <button class="btn tiny" data-act="criteria">판단 기준</button></header>
    ${due ? `<div class="notice warn">꾸준히 ${S.state.sessionsSinceDeload}회 운동했어요. 피로를 풀고 더 크게 오르도록 <b>디로드 주간</b>(세트 절반, 가볍게)을 권해요.
      <div class="btns"><button class="btn small primary" data-act="start-deload">이번 주 디로드</button><button class="btn small" data-act="skip-deload">나중에</button></div></div>` : ''}
    ${deload ? `<div class="notice">디로드 중 · ${S.state.deloadLeft}회 남음. 세트 절반, 가볍게.</div>` : ''}
    ${pastBanner()}
    <button class="btn primary huge" data-act="flow-start">오늘 운동 시작</button>
    <section class="card"><h3>부위별 마지막 운동</h3>
      <div class="part-last">${S.program.days.map((d) => { const t = lastDoneFor(d.id); return `<div><b>${esc(d.name)}</b><small>${t ? daysAgo(t) : '아직 안 함'}</small></div>`; }).join('')}</div>
      ${last ? `<p class="muted small">지난 운동: ${dateTxt(last.date)} ${esc(last.dayName)}</p>` : ''}</section>`;
}

// 부위 고르기 (여러 개 가능) + 컨디션
function viewParts(f) {
  return `
    <header class="top"><div><small>1 / 3</small><h2>어느 부위 할까요?</h2></div><button class="btn tiny" data-act="flow-cancel">취소</button></header>
    <p class="muted small">여러 개 골라도 돼요. 오래 안 한 부위를 미리 골라 뒀어요.</p>
    <div class="day-pick parts">${S.program.days.map((d) => { const t = lastDoneFor(d.id); return `
      <button class="${f.parts.includes(d.id) ? 'on' : ''}" data-act="flow-part" data-id="${d.id}"><b>${esc(d.name)}</b><small>${GOALS[dayGoal(d, S.profile)].label} · ${t ? daysAgo(t) : '아직 안 함'}</small></button>`; }).join('')}</div>
    <div class="card feel"><b>오늘 컨디션</b>
      <div class="chips wrap">${FEELINGS.map((x) => `<button class="chip ${S.state.feeling === x ? 'on' : ''}" data-act="feel" data-v="${x}">${x}</button>`).join('')}</div></div>
    <button class="btn primary big" data-act="flow-next" ${f.parts.length ? '' : 'disabled'}>다음</button>`;
}

// 지난번 그대로 / 새로 추천
function viewMode(f) {
  const names = f.parts.map((id) => findDay(id)?.name).join(' + ');
  const exs = f.parts.flatMap((id) => findDay(id)?.exercises || []);
  return `
    <header class="top"><div><small>2 / 3 · ${esc(names)}</small><h2>어떤 프로그램으로 할까요?</h2></div><button class="btn tiny" data-act="flow-back">뒤로</button></header>
    <button class="card choice as-btn block" data-act="flow-mode" data-v="last">
      <b>지난번 운동 그대로</b><small>${exs.length ? esc(exs.map((x) => x.name).join(', ')) : '이 부위에 정해 둔 종목이 없어요'}</small>
      <small class="muted">${S.apiKey && S.state.aiAuto ? '✨ AI가 기록을 보고 오늘 무게·횟수·세트·휴식·순서를 정해요' : '기록을 보고 오늘 무게·횟수를 정해요'}</small></button>
    <div class="card choice ${S.apiKey ? '' : 'disabled'}">
      <b>✨ 새 프로그램 추천받기</b><small>${(S.profile.gym || []).length ? `내 헬스장 기구 ${S.profile.gym.length}개 중에서` : '헬스장 기구 목록이 비어 있어서 해 본 종목 위주로'} 종목·순서·무게·횟수·휴식을 새로 짜요</small>
      ${S.apiKey ? `<textarea id="flow-req" rows="2" placeholder="요청(선택): 예) 오늘은 40분만 / 허리가 좀 뻐근해요 / 레그 프레스는 꼭 넣어 줘">${esc(f.request || '')}</textarea>
      <button class="btn primary" data-act="flow-mode" data-v="new">추천받기</button>` : '<small class="muted">AI 트레이너 탭에서 API 키를 넣으면 쓸 수 있어요</small>'}</div>`;
}

// 받은 프로그램 미리 보기
function viewPlan(f) {
  const names = f.parts.map((id) => findDay(id)?.name).join(' + ');
  const head = `<header class="top"><div><small>3 / 3 · ${esc(names)}</small><h2>오늘 프로그램</h2></div><button class="btn tiny" data-act="flow-back">뒤로</button></header>`;
  if (f.plan === 'loading') return `${head}<div class="notice ai">✨ ${f.mode === 'new' ? 'AI 트레이너가 오늘 프로그램을 짜고 있어요… (30초~1분)' : 'AI 트레이너가 지난 기록을 보고 오늘 무게를 정하고 있어요…'} 그동안 몸을 푸세요.</div>`;
  if (!f.plan) return `${head}<div class="notice warn">프로그램을 받지 못했어요: ${esc(f.error || '')}</div>
    <div class="btns"><button class="btn primary" data-act="flow-retry">다시 시도</button>${f.mode === 'last' ? '<button class="btn" data-act="flow-engine">AI 없이 기록대로</button>' : ''}</div>`;
  const p = f.plan;
  return `${head}
    ${p.note ? `<div class="notice ai">✨ ${esc(p.note)}</div>` : ''}
    ${(() => { const ns = allNotes().filter((n) => n.dayIds.some((id) => f.parts.includes(id))).slice(0, 3);
      return ns.length ? `<div class="notice memo-box"><b>지난 메모</b>${ns.map((n) => `<div class="note-line">📝 <small class="muted">${noteAgo(n.at)}</small> ${n.exName ? `<b>${esc(n.exName)}</b> ` : ''}${esc(n.text)}</div>`).join('')}</div>` : ''; })()}
    <section class="card">${p.items.map((it, i) => {
      const ex = it.exId ? findEx(it.exId) : null;
      const last = ex ? historyFor(ex.id)[0] : null;
      return `<div class="preview">
        <div class="p-name"><b><span class="ord">${i + 1}</span>${esc(ex?.name || it.name)}</b> <span class="eq">${eqLabel(ex?.eq || it.eq)}</span>${f.parts.length > 1 ? `<span class="goal-tag">${esc(findDay(it.dayId)?.name || '')}</span>` : ''}${ex ? '' : '<span class="goal-tag">처음</span>'}</div>
        <small class="muted">휴식 ${restTxt(it.rest)}${ex?.memo ? ` · ${esc(ex.memo)}` : ''}</small>
        ${last ? `<small class="last">지난번(${daysAgo(last.date)}) ${esc(setsTxt(last.sets))}</small>` : ''}
        ${verdictBlock(it.key, it.weight, it.weight == null ? null : it.reps, it.reason, it.src === 'ai' ? '✨ AI' : '', it.sets)}
        <button class="btn tiny danger" data-act="plan-del" data-i="${i}">✕ 삭제</button>
      </div>`; }).join('') || '<p class="muted">종목이 없어요. 아래에서 넣거나 새로 추천받으세요.</p>'}
      <button class="btn" data-act="plan-add">+ 운동 추가</button></section>
    ${f.mode === 'new' ? `<label class="checkline card"><input type="checkbox" id="flow-save" ${f.saveDefault ? 'checked' : ''}> 다음에 '지난번 운동 그대로'를 고르면 이 종목들로 하기</label>` : ''}
    <button class="btn primary big" data-act="flow-go" ${p.items.length ? '' : 'disabled'}>운동 시작</button>
    <button class="btn link" data-act="flow-retry">${f.mode === 'new' ? '다른 프로그램 추천받기' : '다시 받기'}</button>`;
}

// '지난번 그대로': 그 부위를 마지막으로 한 날 실제로 한 종목을, 한 순서대로
// (그 뒤에 프로그램 탭에서 새로 넣은 종목은 뒤에 붙임, 지운 종목은 뺌)
function lastSessionExercises(dayId) {
  const d = findDay(dayId); if (!d) return [];
  const own = new Set(d.exercises.map((x) => x.id));
  const sessions = [...S.sessions].sort((a, b) => (a.date < b.date ? 1 : -1));
  for (const s of sessions) {
    const only = (s.dayIds || [s.dayId]).length === 1 && (s.dayIds || [s.dayId])[0] === dayId;
    const list = s.entries.filter((e) => e.sets.some((x) => x.done && !x.warmup))
      .filter((e) => e.dayId === dayId || own.has(e.exId) || (only && !dayOfEx(e.exId)))
      .map((e) => findEx(e.exId)).filter((x) => x && !x.benched);
    if (!list.length) continue;
    const added = d.exercises.filter((x) => x.addedAt && x.addedAt > s.date && !list.includes(x));
    // 새로 넣은 종목은 프로그램에서의 자리로 (예: 데드리프트를 맨 앞에 넣었으면 맨 앞)
    const out = [...list];
    for (const x of added) out.splice(Math.min(d.exercises.indexOf(x), out.length), 0, x);
    return [...new Set(out)];
  }
  return [];
}

// 기록대로(규칙 엔진) 짠 오늘 프로그램
function enginePlan(dayIds, deload) {
  const items = [];
  for (const id of dayIds) {
    const d = findDay(id); if (!d) continue;
    const last = lastSessionExercises(id);
    // 부위를 여러 개 하면 시간 안에 끝나게 종목당 세트를 줄임 (engineItem)
    // '지난번 그대로'는 세트 수도 지난번에 한 그대로 (부위를 여러 개 해도 줄이지 않음)
    for (const ex0 of (last.length ? last : d.exercises)) items.push(engineItem(ex0, id, 1, deload, lastSetCount(ex0.id)));
  }
  return { note: '', items, source: 'engine' };
}

// '같은 무게'(한 번 더·횟수 늘리기)면 AI가 적은 숫자 대신 지난 무게 그대로 (47kg을 47.5로 반올림하는 일 막기)
function sameW(key, ex) {
  if (!ex || (key !== 'hold' && key !== 'more')) return null;
  const h = historyFor(ex.id)[0]; const ws = h ? h.sets.filter((x) => x.done && !x.warmup && Number(x.w) > 0) : [];
  const w = ws.length ? Math.max(...ws.map((x) => Number(x.w))) : Number(ex.weight);
  return w > 0 ? w : null;
}
const snapFor = (ex, eq, w, inc) => (w > 0 ? (snapWeight({ eq, ...(ex || {}) }, w) ?? roundTo(w, Math.min(inc || 2.5, 2.5) / 2)) : null);

async function aiLastPlan(p, f, deload) {
  const label = f.parts.map((id) => { const d = findDay(id); return `${d.name}(${GOALS[dayGoal(d, S.profile)].label}${d.memo ? `, ${d.memo}` : ''})`; }).join(' + ');
  const entries = p.items.map((it) => { const ex = findEx(it.exId); return { ex: { ...ex, _part: findDay(it.dayId)?.name, _goal: it.goal, _lastSets: lastSetCount(ex.id) }, history: historyFor(ex.id), engine: { weight: ex.weight, label: (V[it.key] || V.hold).label } }; });
  const out = await planToday({ apiKey: S.apiKey, profile: S.profile, day: { label, name: label }, entries, feeling: S.state.feeling, deload, notes: notesForAi() });
  for (const r of out.exercises) {
    const it = p.items.find((x) => x.exId === r.exerciseId); if (!it) continue;
    const ex = findEx(it.exId);
    it.key = AI_V[r.verdict] || it.key;
    it.weight = sameW(it.key, ex) ?? (r.weightKg > 0 ? snapFor(ex, ex.eq, r.weightKg, ex.inc) : it.weight);
    it.reps = clamp(r.targetReps, 1, 60, it.reps); it.repsArr = null;
    it.sets = clamp(r.sets, 1, 10, it.sets); it.rest = clamp(r.restSec, 30, 300, it.rest);
    it.reason = r.reason; it.src = 'ai';
  }
  const rank = new Map((out.order || []).map((id, i) => [id, i]));
  p.items.sort((a, b) => (rank.get(a.exId) ?? 99) - (rank.get(b.exId) ?? 99));
  return { ...p, note: out.note, source: 'ai' };
}

async function aiNewPlan(f, deload) {
  const parts = f.parts.map((id) => { const d = findDay(id); return { id, name: d.name, goal: GOALS[dayGoal(d, S.profile)].label, memo: d.memo }; });
  const today = new Date();
  const pool = allExercises().map((ex) => ({
    id: ex.id, name: ex.name, equipment: EQUIPMENT[ex.eq]?.label || ex.eq, part: dayOfEx(ex.id)?.name || '', memo: ex.memo || undefined,
    weight: ex.weight, range: `${ex.repMin}–${ex.repMax}회`, stack: stackTxt(ex) || undefined,
    recent: historyFor(ex.id).slice(0, 2).map((h) => `${Math.round((today - new Date(h.date)) / 86400000)}일 전: ${setsTxt(h.sets)}`),
  }));
  const out = await recommendSession({ apiKey: S.apiKey, profile: S.profile, parts, pool, feeling: S.state.feeling, request: f.request, deload, notes: notesForAi() });
  const items = out.exercises.map((r) => {
    const part = parts.find((x) => x.name === r.part) || parts[0];
    const ex = findEx(r.existingId) || allExercises().find((x) => normName(x.name) === normName(r.name)) || null;
    const eq = ex?.eq || (EQUIPMENT[r.equipment] ? r.equipment : 'machine');
    return {
      exId: ex?.id || null, name: r.name, eq, type: r.type, inc: r.incrementKg > 0 ? r.incrementKg : null,
      dayId: part.id, goal: dayGoal(findDay(part.id), S.profile),
      key: AI_V[r.verdict] || 'find', weight: sameW(AI_V[r.verdict], ex) ?? snapFor(ex, eq, r.weightKg, ex?.inc || r.incrementKg),
      reps: clamp(r.targetReps, 1, 60, 10), sets: clamp(r.sets, 1, 10, 3), rest: clamp(r.restSec, 30, 300, 90), reason: r.reason, src: 'ai',
    };
  });
  return { note: out.note, items, source: 'ai' };
}

async function makePlan(useEngine = false) {
  const f = flow(); if (!f) return;
  const deload = S.state.deloadLeft > 0;
  f.step = 'plan'; f.error = '';
  if (f.mode === 'last' && (useEngine || !S.apiKey || !S.state.aiAuto)) { f.plan = enginePlan(f.parts, deload); persist(); render(); return; }
  f.plan = 'loading'; persist(); render(); window.scrollTo(0, 0);
  try {
    const plan = f.mode === 'new' ? await aiNewPlan(f, deload) : await aiLastPlan(enginePlan(f.parts, deload), f, deload);
    if (flow() !== f) return; // 그 사이 취소했으면 무시
    f.plan = plan;
  } catch (err) {
    if (flow() !== f) return;
    f.plan = null; f.error = err.message;
  }
  persist(); render();
}

// 처음 하는 종목은 기록이 붙도록 만들어 둠 (기본 종목 목록에는 안 넣고 따로 보관)
function materialize(it) {
  if (it.exId && findEx(it.exId)) return findEx(it.exId);
  const ex = makeExercise({ name: it.name, type: it.type, eq: it.eq, inc: it.inc || undefined }, S.profile, {
    weight: it.weight, estimated: it.weight != null, sets: it.sets, rest: it.rest, ...(it.eqFixed ? { eqFixed: true } : {}), memo: /원\s*암/.test(it.name) ? '한 팔 기준' : '' }, it.goal);
  if (it.reps < ex.repMin) ex.repMin = it.reps;
  if (it.reps > ex.repMax) ex.repMax = it.reps;
  (S.program.extra ||= []).push(ex); it.exId = ex.id; addToGym([ex.name]);
  return ex;
}

// 프로그램 한 줄 → 운동 화면의 종목 카드
function makeEntry(it, ex0, wu, deload) {
  const ex = deload ? deloadPlan(ex0) : ex0;
  const w = it.weight ?? '';
  return {
    exId: ex0.id, name: ex0.name, eq: ex0.eq, memo: ex0.memo || '', type: ex0.type, wu, goal: it.goal, dayId: it.dayId,
    plan: { sets: it.sets, repMin: ex.repMin, repMax: ex.repMax, rpe: ex.rpe, weight: ex0.weight, rest: it.rest, inc: ex0.inc, stack: ex0.stack, base: ex0.base, addOn: ex0.addOn, addKg: ex0.addKg },
    engine: engineVerdict(ex0), ai: it.src === 'ai' ? { key: it.key, weight: it.weight, reps: it.reps, sets: it.sets, reason: it.reason } : null, touched: false,
    sets: [...warmupSets(ex0, it.weight, wu, it.goal), ...Array.from({ length: it.sets }, (_, k) => ({ w, reps: it.repsArr?.[k] ?? it.reps, rpe: '', feel: '', done: false }))],
  };
}

// 규칙 엔진으로 한 종목 처방
// 그 종목을 마지막으로 했을 때 작업 세트 수
function lastSetCount(exId) {
  const h = historyFor(exId)[0];
  return h ? h.sets.filter((x) => x.done && !x.warmup).length || null : null;
}

function engineItem(ex0, dayId, nParts, deload, lastSets = null) {
  const d = findDay(dayId); const ex0s = lastSets ? { ...ex0, sets: lastSets } : ex0;
  const ex = deload ? deloadPlan(ex0s) : ex0s; const ev = engineVerdict(ex0);
  const repsArr = plannedReps(ex, deload);
  return { exId: ex0.id, dayId, goal: dayGoal(d, S.profile), key: deload ? 'hold' : ev.key, weight: ex.weight, reps: repsArr[0], repsArr,
    sets: nParts > 1 ? Math.min(ex.sets, 3) : ex.sets, rest: ex.rest, reason: deload ? '디로드라 같은 무게로 가볍게.' : ev.reason, src: 'engine' };
}

// 받은 프로그램으로 운동 시작
function startFromPlan() {
  const f = flow(); const plan = f?.plan; if (!plan?.items?.length) return;
  const deload = S.state.deloadLeft > 0;
  for (const it of plan.items) materialize(it);
  if (f.mode === 'new' && f.saveDefault) {
    for (const id of f.parts) {
      const d = findDay(id); const keep = plan.items.filter((it) => it.dayId === id).map((it) => findEx(it.exId));
      S.program.extra = [...(S.program.extra || []).filter((x) => !keep.includes(x)), ...d.exercises.filter((x) => !keep.includes(x))];
      for (const x of keep) for (const d2 of S.program.days) d2.exercises = d2.exercises.filter((y) => y !== x);
      d.exercises = keep;
    }
  }
  const exs = plan.items.map((it) => findEx(it.exId));
  const levels = warmupLevels(exs);
  const names = f.parts.map((id) => findDay(id)?.name).filter(Boolean);
  const cur = {
    id: uid(), date: new Date().toISOString(), dayIds: [...f.parts], dayId: f.parts[0], dayName: names.join(' + '),
    dayGoal: plan.items[0]?.goal || S.profile.goal, deload, mode: f.mode,
    feeling: S.state.feeling || '', ai: plan.source === 'ai' ? 'done' : null, aiNote: plan.note || '', aiError: '',
    entries: plan.items.map((it, i) => makeEntry(it, exs[i], S.state.warmups !== false ? levels[i] : null, deload)),
  };
  S.state.current = cur; S.state.flow = null; S.state.feeling = '';
  persist(); keepAwake(true); render(); window.scrollTo(0, 0);
  if (S.state.watchRemind !== false) watchModal('start');
}

/* ----- 갤럭시 워치: 시작·종료 알림, 휴식 끝 알림(폰 알림 → 워치로 넘어가 진동) ----- */
function watchModal(kind) {
  const start = kind === 'start';
  modal(`<div class="watch-pop"><div class="watch-ico">⌚</div>
    <h2>${start ? '워치도 운동 시작!' : '워치도 운동 종료!'}</h2>
    <p>${start ? '갤럭시 워치에서 <b>운동 → 웨이트 트레이닝</b>을 시작하세요.<br>심박수·칼로리는 삼성 헬스에, 무게·횟수는 이 앱에 남아요.' : '갤럭시 워치에서 운동을 <b>종료</b>하세요.<br>그래야 삼성 헬스에 오늘 운동 시간이 맞게 남아요.'}</p>
    <button class="btn primary big" data-close>${start ? '시작했어요' : '종료했어요'}</button></div>`);
}
const notifyOk = () => 'Notification' in window && Notification.permission === 'granted';
async function notify(title, body) {
  if (!notifyOk()) return false;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opt = { body, tag: 'rest', renotify: true, vibrate: [300, 120, 300, 120, 300], icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' };
    if (reg) await reg.showNotification(title, opt); else new Notification(title, opt);
    return true;
  } catch { return false; }
}
async function closeRestNotes() {
  try { const reg = await navigator.serviceWorker?.getRegistration(); for (const n of (await reg?.getNotifications({ tag: 'rest' })) || []) n.close(); } catch { /* 무시 */ }
}
async function askNotify() {
  if (!('Notification' in window)) { toast('이 브라우저는 알림을 못 보내요'); return false; }
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') { alert('알림이 막혀 있어요. 크롬(또는 앱) 설정 → 사이트 설정 → 알림에서 이 사이트를 허용으로 바꿔 주세요.'); return false; }
  return (await Notification.requestPermission()) === 'granted';
}

// 부위에 맞는 종목 후보 (프로그램 + 따로 보관한 종목), 지금 빼고 싶은 것 제외
function candidatesFor(dayId, excludeIds) {
  const d = findDay(dayId); const r = normName(d?.name || '');
  const regionMatch = (x) => normName(PART_NAMES[regionOf(x)] || '') === r;
  const list = [...(d?.exercises || []), ...(S.program.extra || []).filter(regionMatch), ...S.program.days.filter((x) => x !== d).flatMap((x) => x.exercises).filter(regionMatch)];
  return [...new Set(list)].filter((x) => !excludeIds.includes(x.id));
}

// 운동 중: 머신을 누가 쓰고 있으면 다른 종목으로
function swapExercise(ei) {
  const cur = S.state.current; const e = cur.entries[ei]; if (!e) return;
  const dayId = e.dayId || dayOfEx(e.exId)?.id || cur.dayIds?.[0] || cur.dayId;
  const day = findDay(dayId);
  const local = candidatesFor(dayId, cur.entries.map((x) => x.exId));
  const optBtn = (o, i, src) => `<button class="card choice as-btn block" data-pick="${src}:${i}"><b>${esc(o.name)}</b> <span class="eq">${eqLabel(o.eq)}</span>
    <small>${o.weight == null ? '무게 찾기' : `${kg(o.weight)} × ${o.reps}회 × ${o.sets}세트`}${o.reason ? ` · ${esc(o.reason)}` : ''}</small></button>`;
  const localItems = local.map((x) => engineItem(x, dayId, (cur.dayIds || [1]).length, cur.deload)).map((it) => ({ ...it, name: findEx(it.exId).name, eq: findEx(it.exId).eq }));
  let aiItems = null;
  const close = modal(`<h2>${esc(e.name)} 대신</h2>
    <p class="muted small">같은 부위(${esc(day?.name || '')})에서 골라요. 고르면 이 종목 자리에 들어가요.</p>
    <div id="swap-ai">${S.apiKey ? '<p class="notice ai">✨ AI 트레이너가 비슷한 종목을 찾는 중…</p>' : ''}</div>
    ${localItems.length ? `<h4>해 본 종목</h4>${localItems.map((o, i) => optBtn(o, i, 'l')).join('')}` : (S.apiKey ? '' : '<p class="muted">같은 부위에 다른 종목이 없어요. AI 키를 넣으면 헬스장 기구 목록에서 찾아 줘요.</p>')}
    <div class="btns"><button class="btn" data-close>닫기</button></div>`, (m, closeFn) => {
    m.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-pick]'); if (!b) return;
      const [src, i] = b.dataset.pick.split(':'); const it = src === 'l' ? localItems[Number(i)] : aiItems?.[Number(i)]; if (!it) return;
      const ex0 = materialize(it);
      const ne = makeEntry(it, ex0, e.wu, cur.deload);
      ne.swappedFrom = e.name;
      S.state.current.entries.splice(ei, 1, ne);
      persist(); closeFn(); render(); toast(`${ex0.name}(으)로 바꿨어요`);
    });
  });
  if (!S.apiKey) return;
  const today = new Date();
  const pool = allExercises().map((ex) => ({ id: ex.id, name: ex.name, equipment: EQUIPMENT[ex.eq]?.label || ex.eq, part: dayOfEx(ex.id)?.name || '', weight: ex.weight,
    recent: historyFor(ex.id).slice(0, 2).map((h) => `${Math.round((today - new Date(h.date)) / 86400000)}일 전: ${setsTxt(h.sets)}`) }));
  const work = workOf(e);
  suggestSwap({ apiKey: S.apiKey, profile: S.profile, part: { name: day?.name || '', goal: GOALS[e.goal]?.label || '' },
    current: { name: e.name, equipment: eqLabel(e.eq), weight: work[0]?.w, reps: work[0]?.reps, sets: work.length },
    today: cur.entries.map((x) => x.name), pool, feeling: cur.feeling, notes: notesForAi({ withCurrent: true }) }).then((out) => {
    aiItems = out.options.map((r) => {
      const ex = findEx(r.existingId) || allExercises().find((x) => normName(x.name) === normName(r.name)) || null;
      const eq = ex?.eq || (EQUIPMENT[r.equipment] ? r.equipment : 'machine');
      return { exId: ex?.id || null, name: r.name, eq, type: r.type, inc: r.incrementKg > 0 ? r.incrementKg : null, dayId, goal: e.goal || dayGoal(day, S.profile),
        key: AI_V[r.verdict] || 'find', weight: sameW(AI_V[r.verdict], ex) ?? snapFor(ex, eq, r.weightKg, ex?.inc || r.incrementKg),
        reps: clamp(r.targetReps, 1, 60, 10), sets: clamp(r.sets, 1, 10, 3), rest: clamp(r.restSec, 30, 300, 90), reason: r.reason, src: 'ai' };
    }).filter((it) => !cur.entries.some((x) => x.exId === it.exId && it.exId));
    const box = document.getElementById('swap-ai'); if (!box) return;
    box.innerHTML = `<h4>✨ AI 추천</h4>${aiItems.map((o, i) => optBtn(o, i, 'a')).join('')}`;
  }).catch((err) => { const box = document.getElementById('swap-ai'); if (box) box.innerHTML = `<p class="notice warn">AI 추천 실패: ${esc(err.message)}</p>`; });
}

// 운동 추가: 오늘 부위의 해 본 종목 / 다른 부위 종목 / 처음 하는 머신 이름 → 프로그램 한 줄(item)
function pickExercise(parts, excludeIds, onPick) {
  const nParts = parts.length; const deload = S.state.current?.deload ?? S.state.deloadLeft > 0;
  const groups = parts.map((id) => ({ id, name: findDay(id)?.name, list: candidatesFor(id, excludeIds) }));
  const others = S.program.days.filter((d) => !parts.includes(d.id) && d.exercises.some((x) => !excludeIds.includes(x.id)));
  const chips = (g, list) => list.map((x) => `<button class="chip" data-add="${g}:${x.id}">${esc(x.name)}</button>`).join('');
  modal(`<h2>운동 추가</h2>
    ${groups.map((g) => `<h4>${esc(g.name)}</h4><div class="chips wrap">${chips(g.id, g.list) || '<small class="muted">다른 종목이 없어요</small>'}</div>`).join('')}
    ${others.length ? `<details><summary class="muted small">다른 부위 종목</summary>${others.map((d) => `<h4>${esc(d.name)}</h4><div class="chips wrap">${chips(d.id, d.exercises.filter((x) => !excludeIds.includes(x.id)))}</div>`).join('')}</details>` : ''}
    <label>처음 하는 운동이면 이름을 적어요<input id="add-name" placeholder="예: 해머 스트렝스 로우, 사이드 레터럴 레이즈"></label>
    ${eqSelect('add-eq')}
    <div class="btns"><button class="btn" data-close>닫기</button><button class="btn primary" id="add-new">넣기</button></div>`, (m, close) => {
    m.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-add]'); if (!b) return;
      const [dayId, exId] = b.dataset.add.split(':');
      onPick(engineItem(findEx(exId), dayId, nParts, deload)); close();
    });
    m.querySelector('#add-new').onclick = () => {
      const name = m.querySelector('#add-name').value.trim(); if (!name) return toast('이름을 적어 주세요');
      const g = withEq(guessExercise(name), m.querySelector('#add-eq').value);
      const dayId = parts.find((id) => normName(findDay(id)?.name) === normName(PART_NAMES[regionOf(g)] || '')) || parts[0];
      const goal = dayGoal(findDay(dayId), S.profile); const pr = makeExercise(g, S.profile, {}, goal);
      onPick({ exId: null, name: g.name, eq: g.eq, eqFixed: g.eqFixed, type: g.type, inc: g.inc, dayId, goal, key: 'find', weight: null, reps: pr.repMin, sets: pr.sets, rest: pr.rest,
        reason: '처음 하는 종목이에요. 적당할 것 같은 무게로 첫 세트를 해 보고 느낌을 누르면 다음 세트부터 맞춰 드려요.', src: 'engine' });
      addToGym([g.name]); close();
    };
  });
}

// 프로그램 미리 보기에서 운동 추가
function addToPlan() {
  const f = flow(); const p = f.plan;
  pickExercise(f.parts, p.items.map((it) => it.exId).filter(Boolean), (it) => { p.items.push(it); persist(); render(); toast(`${it.name || findEx(it.exId)?.name} 추가했어요`); });
}

// 운동 중에 운동 추가 (맨 뒤에 붙음)
function addToSession() {
  const cur = S.state.current; if (!cur) return;
  pickExercise(cur.dayIds || [cur.dayId], cur.entries.map((e) => e.exId), (it) => {
    const ex0 = materialize(it);
    cur.entries.push(makeEntry(it, ex0, null, cur.deload));
    persist(); render(); toast(`${ex0.name} 추가했어요 (맨 아래)`);
  });
}

// 오래 안 한 부위를 미리 골라 둠
function suggestParts() {
  const dayKey = (t) => (t ? new Date(t).toDateString() : '');
  const ds = S.program.days.filter((d) => d.exercises.length).map((d) => ({ d, t: lastDoneFor(d.id) }));
  if (!ds.length) return [];
  const oldest = ds.reduce((a, b) => (!a.t ? a : !b.t ? b : a.t < b.t ? a : b));
  // 같은 날 같이 한 부위는 같이 고름 (예: 가슴 + 어깨)
  return ds.filter((x) => dayKey(x.t) === dayKey(oldest.t)).map((x) => x.d.id);
}

async function askAiToday() {
  const cur = S.state.current; if (!cur) return;
  const day = findDay(cur.dayId); if (!day) return;
  cur.ai = 'loading'; cur.aiError = ''; persist(); render();
  try {
    const entries = day.exercises.map((ex) => ({ ex, history: historyFor(ex.id), engine: { weight: ex.weight, label: (V[engineVerdict(ex).key] || V.hold).label } }));
    const out = await planToday({ apiKey: S.apiKey, profile: S.profile, day, entries, feeling: cur.feeling, deload: cur.deload, notes: notesForAi({ withCurrent: true }) });
    if (S.state.current?.id !== cur.id) return; // 그 사이 운동이 끝났으면 무시
    const c = S.state.current;
    for (const r of out.exercises) {
      const e = c.entries.find((x) => x.exId === r.exerciseId); if (!e) continue;
      const step = e.plan.inc || 2.5;
      const key = AI_V[r.verdict] || 'hold';
      e.ai = { key, weight: sameW(key, findEx(e.exId)) ?? (r.weightKg > 0 ? (snapWeight({ eq: e.eq, ...e.plan }, r.weightKg) ?? roundTo(r.weightKg, Math.min(step, 2.5) / 2)) : null), reps: clamp(r.targetReps, 1, 60, null), sets: clamp(r.sets, 1, 10, null), reason: r.reason };
      // 아직 손대지 않은 종목이면 AI 무게·횟수를 바로 채움
      if (!e.touched && !e.sets.some((s) => s.done)) applyAi(e);
    }
    // AI가 정한 오늘 순서: 이미 시작한 종목은 그 자리에 두고 나머지를 AI 순서대로
    const rank = new Map((out.order || []).map((id, i) => [id, i]));
    if (rank.size) {
      const started = c.entries.filter((e) => e.sets.some((s) => s.done));
      const rest = c.entries.filter((e) => !started.includes(e)).sort((a, b) => (rank.get(a.exId) ?? 99) - (rank.get(b.exId) ?? 99));
      const before = c.entries.map((e) => e.exId).join();
      c.entries = [...started, ...rest];
      // 프로그램에도 반영해서 다음에 미리 볼 때도 이 순서로
      if (day && !started.length) day.exercises.sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99));
      if (before !== c.entries.map((e) => e.exId).join()) c.aiNote = `${out.note} (순서도 오늘 컨디션에 맞게 바꿨어요)`;
      else c.aiNote = out.note;
    } else c.aiNote = out.note;
    c.ai = 'done';
  } catch (err) {
    if (S.state.current?.id === cur.id) { S.state.current.ai = 'error'; S.state.current.aiError = err.message; }
  }
  persist(); render();
}

const workOf = (e) => e.sets.filter((s) => !s.warmup);

function applyAi(e) {
  if (!e.ai) return;
  // 세트 수: 아직 안 한 작업 세트만 늘리거나 줄임 (웜업은 따로)
  if (e.ai.sets) {
    const done = workOf(e).filter((s) => s.done).length;
    while (workOf(e).length < e.ai.sets) { const last = workOf(e).at(-1) || { w: '', reps: e.plan.repMin }; e.sets.push({ w: last.w, reps: last.reps, rpe: '', feel: '', done: false }); }
    while (workOf(e).length > Math.max(e.ai.sets, done) && !e.sets.at(-1).done && !e.sets.at(-1).warmup) e.sets.pop();
  }
  for (const s of e.sets) {
    if (s.done || s.warmup) continue;
    if (e.ai.weight != null) s.w = e.ai.weight;
    if (e.ai.reps) s.reps = e.ai.reps;
  }
  // 작업 무게가 바뀌었고 웜업을 아직 안 했으면 웜업도 다시 맞춤
  if (e.ai.weight != null && !e.sets.some((s) => s.warmup && s.done)) {
    const warm = warmupSets({ eq: e.eq, ...e.plan }, e.ai.weight, e.wu, S.state.current?.dayGoal);
    e.sets = [...warm, ...workOf(e)];
  }
}

function viewSession(cur) {
  const doneSets = cur.entries.reduce((a, e) => a + workOf(e).filter((s) => s.done).length, 0);
  const allSets = cur.entries.reduce((a, e) => a + workOf(e).length, 0);
  const aiBar = cur.ai === 'loading' ? '<div class="notice ai">✨ AI가 지난 기록을 보고 오늘 무게를 확인하고 있어요… 그동안 몸을 푸세요.</div>'
    : cur.ai === 'error' ? `<div class="notice warn">AI 확인 실패: ${esc(cur.aiError)} <button class="btn small" data-act="ai-retry">다시 시도</button></div>`
      : cur.ai === 'done' && cur.aiNote ? `<div class="notice ai">✨ ${esc(cur.aiNote)}</div>` : '';
  return `
    <header class="top"><div><small>${cur.deload ? '디로드 · ' : ''}운동 중</small><h2>${esc(cur.dayName)}</h2></div>
      <div class="progress"><b>${doneSets}</b>/${allSets}세트</div></header>
    ${aiBar}
    ${allSets && doneSets >= allSets ? '<div class="notice done-all">모든 세트를 끝냈어요! 💪 <button class="btn small primary" data-act="finish">운동 끝내기</button></div>' : ''}
    <div class="notice small">세트 끝나면 누르기 · <b>쉬움</b> 몇 개든 더 할 수 있었다 · <b>적당</b> 쉬지 않고 한 번에 끝냈다 · <b>힘듦</b> 중간에 쉬었다가 채웠다</div>
    ${cur.entries.map((e, ei) => {
      const ai = e.ai; const en = e.engine;
      const last = historyFor(e.exId)[0];
      const work = workOf(e); let n = 0;
      const showAiApply = ai && ((ai.weight != null && work.some((s) => !s.done && Number(s.w) !== ai.weight)) || (ai.sets && work.length !== ai.sets && work.filter((s) => s.done).length <= ai.sets));
      return `
      <section class="card ex" data-ei="${ei}">
        <div class="ex-head"><h3>${esc(e.name)}</h3><span class="eq">${eqLabel(e.eq)}</span></div>
        ${e.memo ? `<small class="memo">${esc(e.memo)}</small>` : ''}
        <small class="muted">휴식 ${restTxt(e.plan.rest)}</small>
        ${last ? `<small class="last">지난번(${daysAgo(last.date)}) ${esc(setsTxt(last.sets))}</small>` : ''}
        ${(() => { const ln = allNotes().find((n) => n.exId === e.exId); return ln ? `<small class="last">📝 지난 메모(${noteAgo(ln.at)}): ${esc(ln.text)}</small>` : ''; })()}
        ${ai ? verdictBlock(ai.key, ai.weight, ai.reps, ai.reason, '✨ AI', ai.sets)
          : verdictBlock(cur.deload ? 'hold' : en.key, en.weight, work[0]?.reps || null, cur.deload ? '디로드라 같은 무게로 가볍게.' : en.reason, '', work.length)}
        ${ai && (ai.key !== en.key || ai.weight !== en.weight) ? `<small class="muted engine-note">규칙 엔진: ${V[en.key]?.label || ''} ${en.weight == null ? '' : kg(en.weight)}</small>` : ''}
        ${showAiApply ? '<button class="btn tiny" data-act="apply-ai">AI 처방으로 채우기</button>' : ''}
        ${e.plan.weight == null && !ai?.weight ? `<p class="hint">가볍게 몸을 푼 뒤 <b>${e.plan.repMin}회를 ${effortTxt(e.plan.rpe)}</b> 할 수 있을 것 같은 무게를 적어 주세요. 다음부터는 트레이너가 정해 줘요.</p>` : ''}
        <div class="sets">
          <div class="set head"><span>세트</span><span>${EQUIPMENT[e.eq]?.perSide ? 'kg (한쪽)' : 'kg'}</span><span>횟수</span><span></span></div>
          ${e.sets.map((s, si) => s.warmup ? `
            <div class="set warm ${s.done ? 'done' : ''}" data-si="${si}">
              <span class="n" title="웜업">W</span>
              <input data-f="w" type="number" inputmode="decimal" step="0.5" min="0" value="${esc(s.w)}" aria-label="웜업 무게">
              <input data-f="reps" type="number" inputmode="numeric" min="0" value="${esc(s.reps)}" aria-label="웜업 횟수">
              <button class="check" data-act="toggle-set" aria-label="웜업 세트 완료">✓</button>
            </div>` : `
            <div class="set ${s.done ? 'done' : ''}" data-si="${si}">
              <span class="n">${++n}</span>
              <input data-f="w" type="number" inputmode="decimal" step="0.5" min="0" value="${esc(s.w)}" aria-label="무게">
              <input data-f="reps" type="number" inputmode="numeric" min="0" value="${esc(s.reps)}" aria-label="횟수">
              <button class="check" data-act="toggle-set" aria-label="세트 완료">✓</button>
              <div class="feelrow" role="group" aria-label="${n}세트 느낌">${Object.entries(FEEL).map(([k, f]) => `<button class="${k} ${s.feel === k ? 'on' : ''}" data-act="set-feel" data-v="${k}" title="${f.hint}">${f.label}</button>`).join('')}</div>
            </div>`).join('')}
        </div>
        ${e.sets.some((s) => s.warmup) ? '<small class="muted warm-note">W = 웜업 세트 · 가볍게 몸 풀기, 증량 판단에는 안 들어가요</small>' : ''}
        <div class="ex-foot"><button class="btn tiny" data-act="add-set">+ 세트</button>${e.sets.some((s) => s.warmup) ? '' : '<button class="btn tiny" data-act="add-warm">+ 웜업</button>'}<button class="btn tiny" data-act="rest" data-sec="${e.plan.rest}">⏱ 휴식 ${restTxt(e.plan.rest)}</button><button class="btn tiny" data-act="note-ex">📝 메모</button><button class="btn tiny danger" data-act="sess-del">✕ 삭제</button></div>
        ${noteLines((cur.notes || []).filter((n) => n.exId === e.exId), 'ex')}
        ${e.sets.some((s) => s.done && !s.warmup) ? '' : `<div class="ex-foot busy"><small class="muted">머신을 누가 쓰고 있으면</small><button class="btn tiny" data-act="later">⤵ 나중에 하기</button><button class="btn tiny" data-act="swap">🔄 다른 걸로 바꾸기</button></div>`}
      </section>`; }).join('')}
    <button class="btn" data-act="sess-add">+ 운동 추가</button>
    <section class="card"><h3>📝 오늘 메모</h3>
      <p class="muted small">컨디션, 아픈 곳, 기구 세팅, 다음에 바꾸고 싶은 것… 적어 두면 다음 운동 때 AI 트레이너가 읽고 프로그램에 반영해요.</p>
      ${noteLines((cur.notes || []).filter((n) => !n.exId), true)}
      <button class="btn" data-act="note-day">+ 메모 쓰기</button></section>
    <button class="btn primary big" data-act="finish">운동 끝내기</button>
    <button class="btn link danger" data-act="cancel-session">이번 운동 취소</button>`;
}

function finishSession() {
  flushInputs();
  const cur = S.state.current;
  if (!cur.entries.some((e) => e.sets.some((s) => s.done))) {
    if (!confirm('완료한 세트가 없어요. 기록 없이 끝낼까요?')) return;
    S.state.current = null; persist(); keepAwake(false); stopTimer(); render(); return;
  }
  const exById = new Map();
  for (const ex of allExercises()) exById.set(ex.id, ex);
  for (const e of cur.entries) {
    const ex = exById.get(e.exId);
    const sets = e.sets.map((s) => ({ ...s, w: Number(s.w) || 0, reps: Number(s.reps) || 0, rpe: s.rpe ? Number(s.rpe) : null }));
    e.sets = sets;
    if (!ex) continue;
    if (ex.benched && !e.swappedFrom && sets.some((x) => x.done && !x.warmup)) delete ex.benched; // 직접 넣어서 했으면 다시 '지난번 그대로'에 나옴
    const d = decide({ ...ex, sets: e.plan.sets }, sets, { deload: cur.deload });
    if (d.nextWeight == null && workSets(sets).length) d.nextWeight = workSets(sets)[0].w;
    e.decision = d;
    if (d.action !== 'skip') { ex.weight = d.nextWeight; ex.failStreak = d.failStreak; ex.estimated = false; }
  }
  cur.finishedAt = new Date().toISOString();
  delete cur.ai;
  S.sessions.unshift(cur);
  S.state.current = null;
  if (cur.deload) { S.state.deloadLeft = Math.max(0, S.state.deloadLeft - 1); if (!S.state.deloadLeft) S.state.sessionsSinceDeload = 0; }
  else S.state.sessionsSinceDeload = (S.state.sessionsSinceDeload || 0) + 1;
  persist(); keepAwake(false); stopTimer(); render();
  showSummary(cur);
}

function showSummary(sess) {
  modal(`<h2>수고했어요! 💪</h2>
    ${S.state.watchRemind !== false ? '<div class="watch-end">⌚ 갤럭시 워치에서도 <b>운동 종료</b>를 누르세요</div>' : ''}
    <p class="muted">${esc(sess.dayName)} · 볼륨 ${sessionVolume(sess).toLocaleString()}kg<br>다음 ${esc(sess.dayName)} 운동 처방이 정해졌어요.</p>
    <label class="memo-after">📝 오늘 운동 메모 (다음 운동 때 AI가 읽어요)<textarea id="sum-note" rows="3" placeholder="예: 전체적으로 쉬웠음 / 무릎이 살짝 불편 / 랫풀다운 그립 넓게가 더 좋았음"></textarea></label>
    <div class="decisions">${sess.entries.filter((e) => e.decision).map((e) => {
      const v = V[e.decision.action] || V.hold;
      return `<div class="verdict ${v.cls}"><div class="v-head"><span class="badge">${v.icon} ${v.label}</span><b>${esc(e.name)}</b>
        <span class="next">다음 ${kg(e.decision.nextWeight)}</span></div><p>${esc(e.decision.reason)}</p></div>`;
    }).join('')}</div>
    <div class="btns"><button class="btn" data-close>닫기</button>${S.apiKey ? '<button class="btn primary" data-go-coach>AI 트레이너 전체 검토</button>' : ''}</div>`,
  (m, close) => {
    // 닫을 때 적어 둔 메모를 저장
    const saveNote = () => { const text = m.querySelector('#sum-note')?.value.trim(); if (!text) return; (sess.notes ||= []).push({ id: uid(), t: new Date().toISOString(), text }); persist(); m.querySelector('#sum-note').value = ''; toast('메모를 저장했어요. 다음 운동 때 AI가 참고해요'); };
    m.parentElement.addEventListener('click', (ev) => { if (ev.target === m.parentElement || ev.target.closest('[data-close],[data-go-coach]')) saveNote(); }, true);
    m.querySelector('[data-go-coach]')?.addEventListener('click', () => { close(); S.tab = 'coach'; render(); runReview(''); });
  });
}

/* ----- 휴식 타이머 ----- */
let timer = null;
function startTimer(sec, saved) {
  stopTimer();
  let bar = document.getElementById('rest-bar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'rest-bar'; document.body.append(bar); }
  timer = saved ? { ...saved } : { end: Date.now() + sec * 1000, label: nextSetLabel() };
  if (!saved) closeRestNotes();
  const save = () => { S.state.rest = timer ? { end: timer.end, label: timer.label, rang: !!timer.rang } : null; persist(); };
  save();
  const tick = () => {
    if (!timer) return;
    const left = Math.max(0, Math.round((timer.end - Date.now()) / 1000));
    bar.className = left === 0 ? 'go' : '';
    bar.innerHTML = left === 0
      ? '<b>다음 세트!</b><button data-t="close">닫기</button>'
      : `<span>휴식</span><b>${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</b>
         <button data-t="-15">−15</button><button data-t="+15">+15</button><button data-t="close">건너뛰기</button>`;
    if (left === 0 && !timer.rang) { timer.rang = true; save(); if (Date.now() - timer.end < 60000) ring(); if (S.state.restNotify) notify('다음 세트! 💪', timer.label || '휴식 끝났어요'); }
    if (left > 0) timer.h = setTimeout(tick, 250);
  };
  bar.onclick = (e) => {
    const t = e.target.dataset.t; if (!t || !timer) return;
    if (t === 'close') return stopTimer();
    timer.end += Number(t) * 1000; clearTimeout(timer.h); timer.rang = false; save(); tick();
  };
  tick();
}
// 알림에 적을 다음 할 세트: '랫 풀다운 47kg × 10회 (3/4세트)'
function nextSetLabel() {
  const c = S.state.current; if (!c) return '';
  for (const e of c.entries) {
    const i = e.sets.findIndex((x) => !x.done); if (i < 0) continue;
    const x = e.sets[i]; const work = e.sets.filter((y) => !y.warmup); const wi = work.indexOf(x);
    return `${e.name} ${x.w ? `${kg(Number(x.w))} × ` : ''}${x.reps ? `${x.reps}회` : ''}${x.warmup ? ' (웜업)' : wi >= 0 ? ` (${wi + 1}/${work.length}세트)` : ''}`;
  }
  return '모든 세트 끝! 운동 끝내기를 누르세요';
}
function stopTimer() {
  if (timer) clearTimeout(timer.h); timer = null; document.getElementById('rest-bar')?.remove();
  if (S.state.rest) { S.state.rest = null; persist(); }
}
let audioCtx = null;
function ring() {
  navigator.vibrate?.([300, 120, 300, 120, 300]);
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.3, 0.6].forEach((t) => { const o = audioCtx.createOscillator(); const g = audioCtx.createGain(); o.frequency.value = 880; g.gain.value = 0.25; o.connect(g).connect(audioCtx.destination); o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + 0.18); });
  } catch { /* 소리 없이 진동만 */ }
}
// iOS는 사용자가 누른 순간에 소리를 깨워 둬야 나중에 울릴 수 있음
const unlockAudio = () => { try { audioCtx ||= new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch { /* 무시 */ } };

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on) { await wakeLock?.release(); wakeLock = null; }
  } catch { /* 지원 안 하면 무시 */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.state.current) keepAwake(true); });

/* ----- 프로그램 ----- */
function viewProgram() {
  const p = S.program;
  return `
    <header class="top"><div><small>${p.source === 'ai' ? '✨ AI가 짠 프로그램' : '내 프로그램'}</small><h2>${esc(p.name)}</h2></div>
      <button class="btn tiny" data-act="criteria">판단 기준</button></header>
    ${p.notes ? `<p class="notes">${esc(p.notes)}</p>` : ''}
    <p class="muted small">세트마다 느낌(쉬움·적당·힘듦)을 눌러 주면 판단이 정확해져요. 부위 이름을 누르면 이름·목표·메모를, 종목을 누르면 기구·횟수·무게를 바꿀 수 있어요.</p>
    ${p.days.map((d, di) => `
      <section class="card day" data-di="${di}">
        <button class="day-head as-btn" data-act="edit-day"><h3>${esc(d.name)} <span class="goal-tag">${GOALS[dayGoal(d, S.profile)].label}</span></h3><span class="muted small">설정 ›</span></button>
        ${d.memo ? `<p class="muted small">${esc(d.memo)}</p>` : ''}
        ${S.busy === 'order:' + d.id ? '<div class="notice ai">✨ AI 트레이너가 처방과 순서를 정하는 중… (30초쯤)</div>' : ''}
        ${d.orderNote ? `<div class="notice ai small">✨ ${esc(d.orderNote)} ${d.prevOrder ? '<button class="btn tiny" data-act="undo-order">되돌리기</button>' : ''}</div>` : ''}
        ${d.exercises.map((ex, xi) => `<div class="plan-line">
          <button class="plan-row as-btn" data-act="edit-ex" data-xi="${xi}">
            <div><b><span class="ord">${xi + 1}</span>${esc(ex.name)}</b> <span class="eq">${eqLabel(ex.eq)}</span>${d.orderReasons?.[ex.id] ? `<small class="why">↳ ${esc(d.orderReasons[ex.id])}</small>` : ''}<small>다음 ${ex.weight == null ? '무게 찾기' : `${kg(ex.weight)} × ${plannedReps(ex)[0]}회`} × ${ex.sets}세트 · ${stackTxt(ex) || `+${ex.inc}kg씩`}${ex.memo ? ` · ${esc(ex.memo)}` : ''}</small></div>
            <div class="w">${ex.pending ? '<span class="tag">✨ 정하는 중</span>' : ex.weight == null ? '<span class="tag">무게 찾기</span>' : `${kg(ex.weight)}${ex.estimated ? '<small>AI 추정</small>' : ''}`}</div>
          </button><button class="x-del" data-act="del-ex" data-xi="${xi}" aria-label="${esc(ex.name)} 삭제">✕</button></div>`).join('')}
        <div class="btns"><button class="btn tiny" data-act="add-ex">+ 운동 추가</button>
          ${d.exercises.length > 1 ? `<button class="btn tiny" data-act="order-day" ${S.busy ? 'disabled' : ''}>✨ 순서 정하기</button>` : ''}</div>
      </section>`).join('')}
    <div class="btns col">
      <button class="btn" data-act="add-day">+ 부위 추가 (예: 팔, 복근)</button>
      <button class="btn" data-act="regen-template">분할 다시 고르기</button>
      <button class="btn" data-act="go-ai-program">✨ AI로 종목 새로 짜기</button>
    </div>`;
}

const goalOptions = (cur) => Object.entries(GOALS).map(([k, g]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${g.label} – ${g.desc}</option>`).join('');
const eqOptions = (cur) => Object.entries(EQUIPMENT).map(([k, e]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${e.label}</option>`).join('');

function editDay(di) {
  const d = S.program.days[di];
  modal(`<h2>운동일 설정</h2><form id="day-form">
    <label>이름<input name="name" value="${esc(d.name)}" required></label>
    <label>이 부위의 목표<select name="goal">${goalOptions(dayGoal(d, S.profile))}</select></label>
    <label>목적 메모 (AI가 판단에 참고해요)<textarea name="memo" rows="2" placeholder="예: 근력 향상 + 하체를 잘 쓰기">${esc(d.memo || '')}</textarea></label>
    <label class="checkline"><input type="checkbox" name="reset"> 종목의 세트·횟수·강도·휴식을 새 목표 기본값으로 바꾸기 (무게는 그대로)</label>
    <div class="btns"><button type="button" class="btn" data-move="-1">▲</button><button type="button" class="btn" data-move="1">▼</button>
      <button type="button" class="btn danger" data-del>삭제</button><span class="grow"></span><button type="button" class="btn" data-close>취소</button><button class="btn primary">저장</button></div></form>`,
  (m, close) => {
    const form = m.querySelector('#day-form');
    form.goal.onchange = () => { if (form.goal.value !== dayGoal(d, S.profile)) form.reset.checked = true; };
    form.onsubmit = (e) => {
      e.preventDefault();
      d.name = form.name.value.trim() || d.name; d.goal = form.goal.value; d.memo = form.memo.value.trim();
      if (form.reset.checked) {
        d.exercises = d.exercises.map((ex) => {
          const def = makeExercise({ name: ex.name, type: ex.type, eq: ex.eq, inc: ex.inc }, S.profile, {}, d.goal);
          return { ...ex, sets: def.sets, repMin: def.repMin, repMax: def.repMax, rpe: def.rpe, rest: def.rest };
        });
      }
      persist(); close(); render();
    };
    m.querySelector('[data-del]').onclick = () => {
      if (S.program.days.length < 2) return toast('운동일이 하나는 있어야 해요');
      if (confirm(`${d.name}을(를) 삭제할까요? (기록은 남아요)`)) { S.program.days.splice(di, 1); persist(); close(); render(); }
    };
    m.querySelectorAll('[data-move]').forEach((b) => b.onclick = () => {
      const list = S.program.days; const to = di + Number(b.dataset.move);
      if (to < 0 || to >= list.length) return;
      [list[di], list[to]] = [list[to], list[di]]; persist(); close(); render();
    });
  });
}

// 종목을 넣으면 AI 키가 있을 때 순서를 바로 정함
function afterAdd(day) {
  if (S.apiKey) reorderDay(day.id);
  else toast(day.exercises.length > 1 ? "추가했어요. '순서 정하기'로 순서를 정리할 수 있어요" : '추가했어요');
}

function editExercise(di, xi) {
  const day = S.program.days[di];
  const goal = dayGoal(day, S.profile);
  if (xi == null) {
    const groups = [['하체 다관절', (e) => e.body === 'lower' && e.type === 'compound'], ['하체 단관절', (e) => e.body === 'lower' && e.type === 'isolation'],
      ['상체 다관절', (e) => e.body === 'upper' && e.type === 'compound'], ['상체 단관절', (e) => e.body === 'upper' && e.type === 'isolation']];
    modal(`<h2>${esc(day.name)}에 종목 추가</h2>
      <p class="muted small">이름만 적으면 ${S.apiKey ? '✨ AI 트레이너가 기구·세트·횟수·시작 무게·순서를 정해 줘요' : '이름으로 기구를 짐작하고 목표에 맞는 기본 처방을 넣어요 (AI 키를 넣으면 AI가 정해 줘요)'}. 여러 개는 한 줄에 하나씩.</p>
      <label>종목 이름<textarea id="c-names" rows="3" placeholder="예:\n해머 스트렝스 체스트 프레스\n사이드 레터럴 레이즈"></textarea></label>
      ${eqSelect('c-eq')}
      <button class="btn primary big" id="custom-add">추가</button>
      <details class="more"><summary>목록에서 고르기</summary>
      ${groups.map(([g, fn]) => `<p class="small muted">${g}</p><div class="chips wrap">${LIBRARY.filter(fn).map((e) => `<button class="chip" data-lib="${e.name}">${esc(e.name)}</button>`).join('')}</div>`).join('')}
      </details>
      <div class="btns"><button class="btn" data-close>닫기</button></div>`, (m, close) => {
      const ta = m.querySelector('#c-names');
      m.addEventListener('click', (e) => {
        const n = e.target.closest('[data-lib]')?.dataset.lib; if (!n) return;
        ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + n; ta.focus();
      });
      m.querySelector('#custom-add').onclick = () => {
        const names = ta.value.split('\n').map((x) => x.trim()).filter(Boolean);
        if (!names.length) return toast('종목 이름을 적어 주세요');
        addToGym(names);
        for (const name of names) {
          const g = withEq(guessExercise(name), m.querySelector('#c-eq').value);
          day.exercises.push(makeExercise(g, S.profile, { pending: !!S.apiKey, ...(g.eqFixed ? { eqFixed: true } : {}), addedAt: new Date().toISOString(), memo: /원\s*암/.test(name) ? '한 팔 기준' : '' }, goal));
        }
        persist(); close(); render(); afterAdd(day);
      };
    });
    return;
  }

  const ex = day.exercises[xi];
  const num = (name, label, v, step = 1) => `<label>${label}<input name="${name}" type="number" inputmode="decimal" step="${step}" value="${v ?? ''}"></label>`;
  modal(`<h2>종목 수정</h2><form id="ex-form">
    <label>종목 이름<input name="name" value="${esc(ex.name)}" required></label>
    <div class="row2"><label>기구<select name="eq">${eqOptions(ex.eq)}</select></label>
      <label>종류<select name="type"><option value="compound" ${ex.type === 'compound' ? 'selected' : ''}>다관절</option><option value="isolation" ${ex.type === 'isolation' ? 'selected' : ''}>단관절</option></select></label></div>
    <label>메모 (시트 높이, 그립, 어떤 기구인지 — AI도 읽어요)<input name="memo" value="${esc(ex.memo || '')}" placeholder="예: 시트 4번 / 한 팔 기준"></label>
    ${num('weight', '현재 무게(kg) · 비우면 무게 찾기', ex.weight, 0.5)}
    <div class="row3">${num('sets', '세트', ex.sets)}${num('repMin', '최소 횟수', ex.repMin)}${num('repMax', '최대 횟수', ex.repMax)}</div>
    <label>강도 (세트 끝에 힘을 얼마나 남길지)<select name="rpe">${[...new Set([...RPES, ex.rpe])].sort((a, b) => a - b).map((r) => `<option value="${r}" ${r === ex.rpe ? 'selected' : ''}>${effortTxt(r)}${r === ex.rpe && !RPES.includes(r) ? ' (지금 값)' : ''}</option>`).join('')}</select></label>
    <div class="row2">${num('inc', '증량(kg)', ex.inc, 0.5)}${num('rest', '휴식(초)', ex.rest, 15)}</div>
    <div class="stackbox" ${ex.eq === 'machine' ? '' : 'hidden'}>
      <div class="row3">${num('base', '맨 윗칸 무게(kg)', ex.base || '', 0.5)}${num('stack', '핀 한 칸 무게(kg) · 비우면 증량 단위대로', ex.stack, 0.5)}${num('addOn', '2.5kg 추가판 개수', ex.addOn || '', 1)}</div>
      <p class="muted small">예: 판에 5 · 12 · 19 · 26…이라고 적혀 있으면 맨 윗칸 5, 한 칸 7이에요. 2.5kg 추가판이 2개 있으면 5 · 7.5 · 10 · 12 · 14.5 · 17 · 19…처럼 맞출 수 있는 무게로만 올리고 내려요. 판에 7 · 14 · 21…이면 맨 윗칸은 비워 두세요.</p></div>
    <button type="button" class="btn link small" data-reset>${GOALS[goal].label} 기본값으로</button>
    <p class="muted small">원판 머신은 한쪽에 꽂은 무게로 적어요(양쪽 합계 아님). 증량 단위도 한쪽 기준이에요. 기구를 바꾸면 무게 기준이 달라지니 무게를 비워서 '무게 찾기'로 다시 시작하는 걸 권해요.</p>
    <div class="btns"><button type="button" class="btn" data-move="-1">▲</button><button type="button" class="btn" data-move="1">▼</button>
      <button type="button" class="btn danger" data-del>삭제</button><span class="grow"></span><button type="button" class="btn" data-close>취소</button><button class="btn primary">저장</button></div></form>`,
  (m, close) => {
    const form = m.querySelector('#ex-form');
    form.eq.onchange = () => { form.inc.value = EQUIPMENT[form.eq.value].step; m.querySelector('.stackbox').hidden = form.eq.value !== 'machine'; };
    form.onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const n = (k, d) => (f.get(k) === '' ? d : Number(f.get(k)));
      const repMin = Math.max(1, n('repMin', 8));
      day.exercises[xi] = {
        ...ex, name: f.get('name').trim() || ex.name, type: f.get('type'), eq: f.get('eq'), memo: f.get('memo').trim(),
        weight: f.get('weight') === '' ? null : n('weight', null),
        sets: Math.max(1, n('sets', 3)), repMin, repMax: Math.max(repMin, n('repMax', repMin)),
        rpe: clamp(n('rpe', 8), 5, 10, 8), inc: Math.max(0.25, n('inc', 2.5)), rest: Math.max(0, n('rest', 90)),
        stack: f.get('eq') === 'machine' && n('stack', 0) > 0 ? n('stack', 0) : null, base: f.get('eq') === 'machine' && n('base', 0) > 0 ? n('base', 0) : null, addOn: Math.max(0, Math.min(6, n('addOn', 0))), addKg: ex.addKg || 2.5,
      };
      if (day.exercises[xi].weight !== ex.weight) { day.exercises[xi].failStreak = 0; day.exercises[xi].estimated = false; }
      persist(); close(); render();
    };
    m.querySelector('[data-reset]').onclick = () => {
      const d = makeExercise({ name: ex.name, type: form.type.value, eq: form.eq.value, inc: ex.inc }, S.profile, {}, goal);
      for (const k of ['sets', 'repMin', 'repMax', 'rest']) form[k].value = d[k];
      if (![...form.rpe.options].some((o) => Number(o.value) === d.rpe)) form.rpe.add(new Option(effortTxt(d.rpe), d.rpe));
      form.rpe.value = String(d.rpe);
    };
    m.querySelector('[data-del]').onclick = () => { if (confirm(`${ex.name}을(를) 프로그램에서 뺄까요? (기록과 무게는 남고, 헬스장 기구로 남아 대체 운동으로 나와요)`)) { benchExercise(day, xi); persist(); close(); render(); } };
    m.querySelectorAll('[data-move]').forEach((b) => b.onclick = () => {
      const list = day.exercises; const to = xi + Number(b.dataset.move);
      if (to < 0 || to >= list.length) return;
      [list[xi], list[to]] = [list[to], list[xi]]; day.orderNote = ''; day.orderReasons = {}; day.prevOrder = null; persist(); close(); render();
    });
  });
}

// 종목 순서 정하기: 키가 있으면 AI, 없으면 규칙(다관절 먼저, 단관절 나중)
async function reorderDay(dayId) {
  const day = findDay(dayId); if (!day || !day.exercises.length) return;
  const hasPending = day.exercises.some((e) => e.pending);
  if (day.exercises.length < 2 && !hasPending) return;
  const before = day.exercises.map((e) => e.id);
  if (!S.apiKey) {
    for (const e of day.exercises) e.pending = false;
    const rank = (e) => (e.type === 'isolation' ? 1 : 0);
    day.exercises = day.exercises.map((e, i) => [e, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
    day.prevOrder = before;
    day.orderNote = '여러 관절을 쓰는 종목을 앞에, 한 관절만 쓰는 종목을 뒤로 정리했어요. (AI 키를 넣으면 AI가 더 자세히 정해 줘요)';
    day.orderReasons = {};
    persist(); render(); return;
  }
  S.busy = 'order:' + dayId; render();
  try {
    const historyByEx = Object.fromEntries(day.exercises.map((e) => [e.id, historyFor(e.id)]));
    const out = await arrangeDay({ apiKey: S.apiKey, profile: S.profile, day, historyByEx });
    const d = findDay(dayId);
    if (d) {
      const byId = new Map(d.exercises.map((e) => [e.id, e]));
      // 새로 넣은 종목: 트레이너 처방 적용
      for (const o of out.order) {
        const e = byId.get(o.exerciseId); if (!e?.pending) continue;
        const repMin = clamp(o.repMin, 1, 50, e.repMin);
        const inc = clamp(o.incrementKg, 0.5, 20, e.inc);
        Object.assign(e, {
          type: o.type === 'isolation' ? 'isolation' : 'compound', eq: !e.eqFixed && EQUIPMENT[o.equipment] ? o.equipment : e.eq,
          sets: clamp(o.sets, 1, 10, e.sets), repMin, repMax: Math.max(repMin, clamp(o.repMax, 1, 60, e.repMax)),
          rpe: roundTo(clamp(o.rpe, 5, 10, e.rpe), 0.5), rest: clamp(o.restSec, 20, 600, e.rest), inc,
          weight: o.startWeightKg > 0 ? roundTo(o.startWeightKg, Math.min(inc, 2.5)) : null,
          estimated: o.startWeightKg > 0, tip: o.howTo || '', pending: false,
        });
      }
      d.exercises = out.order.map((o) => byId.get(o.exerciseId)).filter(Boolean);
      for (const e of byId.values()) if (!d.exercises.includes(e)) d.exercises.push(e); // 그 사이 추가된 종목 보존
      d.prevOrder = before;
      d.orderNote = out.note;
      d.orderReasons = Object.fromEntries(out.order.filter((o) => o.reason).map((o) => [o.exerciseId, o.reason]));
      persist(); toast(hasPending ? 'AI 트레이너가 처방과 순서를 정했어요' : 'AI가 순서를 정했어요');
    }
  } catch (err) {
    // 실패하면 기본 처방으로 두고 나중에 '순서 정하기'로 다시 시도 가능
    const d = findDay(dayId); if (d) for (const e of d.exercises) if (e.pending) e.pending = false;
    persist(); toast(`AI 트레이너 실패: ${err.message} (기본 처방으로 넣었어요)`);
  }
  S.busy = null; render();
}

function undoOrder(dayId) {
  const d = findDay(dayId); if (!d?.prevOrder) return;
  const byId = new Map(d.exercises.map((e) => [e.id, e]));
  const restored = d.prevOrder.map((id) => byId.get(id)).filter(Boolean);
  for (const e of d.exercises) if (!restored.includes(e)) restored.push(e);
  d.exercises = restored; d.prevOrder = null; d.orderNote = ''; d.orderReasons = {};
  persist(); render(); toast('원래 순서로 되돌렸어요');
}

/* ----- 기록 ----- */
function exerciseSeries() {
  const map = new Map();
  for (const s of [...S.sessions].reverse()) {
    if (s.deload) continue;
    for (const e of s.entries) {
      const done = workSets(e.sets);
      if (!done.length) continue;
      const best = done.reduce((b, x) => { const v = e1rm(Number(x.w), Number(x.reps), x.rpe); return v > b.v ? { v, x } : b; }, { v: 0, x: done[0] });
      if (!map.has(e.exId)) map.set(e.exId, { name: e.name, pts: [] });
      map.get(e.exId).pts.push({ date: s.date, e1rm: best.v, top: `${best.x.w}kg × ${best.x.reps}${feelShort(best.x)}`, action: e.decision?.action });
    }
  }
  return map;
}

function lineChart(pts) {
  if (pts.length < 2) return '<p class="muted small">두 번 이상 기록하면 그래프가 보여요.</p>';
  const W = 340, H = 170, L = 40, R = 12, T = 14, B = 26;
  const vals = pts.map((p) => p.e1rm);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(2.5, (hi - lo) * 0.15); lo = Math.floor((lo - pad) / 2.5) * 2.5; hi = Math.ceil((hi + pad) / 2.5) * 2.5;
  const x = (i) => L + (i * (W - L - R)) / (pts.length - 1);
  const y = (v) => T + ((hi - v) * (H - T - B)) / (hi - lo);
  const ticks = [lo, (lo + hi) / 2, hi];
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.e1rm).toFixed(1)}`).join('');
  const d = (iso) => { const t = new Date(iso); return `${t.getMonth() + 1}/${t.getDate()}`; };
  return `<figure class="chart"><figcaption>추정 1RM(kg) 추이 · 점을 누르면 그날 최고 세트</figcaption>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="추정 1RM 추이 그래프">
      ${ticks.map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="ax" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${+t.toFixed(1)}</text>`).join('')}
      <text class="ax" x="${L}" y="${H - 6}">${d(pts[0].date)}</text><text class="ax" x="${W - R}" y="${H - 6}" text-anchor="end">${d(pts.at(-1).date)}</text>
      <path class="line" d="${path}"/>
      ${pts.map((p, i) => `<g class="pt" data-i="${i}"><circle class="hit" cx="${x(i)}" cy="${y(p.e1rm)}" r="14"/><circle class="dot" cx="${x(i)}" cy="${y(p.e1rm)}" r="4.5"/></g>`).join('')}
      <text class="last" x="${x(pts.length - 1) - 6}" y="${y(pts.at(-1).e1rm) - 10}" text-anchor="end">${pts.at(-1).e1rm}</text>
    </svg><div class="tip" hidden></div></figure>`;
}

function viewHistory() {
  const series = exerciseSeries();
  if (!S.sessions.length) return `<header class="top"><h2>기록</h2></header>${pastBanner()}<p class="muted">아직 기록이 없어요. 첫 운동을 끝내면 여기에 쌓여요.</p>`;
  if (!S.histEx || !series.has(S.histEx)) S.histEx = series.keys().next().value;
  const cur = series.get(S.histEx);
  return `
    <header class="top"><h2>기록</h2></header>
    ${series.size ? `<section class="card">
      <select id="hist-ex">${[...series].map(([id, s]) => `<option value="${id}" ${id === S.histEx ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
      ${lineChart(cur.pts)}
      <table class="tbl"><thead><tr><th>날짜</th><th>최고 세트</th><th>추정 1RM</th><th>다음 판단</th></tr></thead><tbody>
      ${[...cur.pts].reverse().slice(0, 8).map((p) => { const v = V[p.action || 'skip'] || V.skip; return `<tr><td>${dateTxt(p.date)}</td><td>${esc(p.top)}</td><td>${p.e1rm}</td><td>${v.icon} ${v.label}</td></tr>`; }).join('')}
      </tbody></table></section>` : ''}
    ${pastBanner()}
    <h3 class="sub">운동 일지</h3>
    ${S.sessions.slice(0, 40).map((s, i) => `
      <details class="card log"><summary><b>${dateTxt(s.date)}</b> ${esc(s.dayName)}${s.deload ? ' <span class="tag">디로드</span>' : ''}<span class="vol">${sessionVolume(s).toLocaleString()}kg</span></summary>
        ${s.feeling ? `<p class="muted small">컨디션: ${esc(s.feeling)}</p>` : ''}
        ${s.entries.map((e) => `<div class="log-ex"><b>${esc(e.name)}</b> <span>${esc(setsTxt(e.sets)) || '건너뜀'}</span>
          ${e.decision ? `<small>${(V[e.decision.action] || V.hold).icon} ${(V[e.decision.action] || V.hold).label} → ${kg(e.decision.nextWeight)}</small>` : ''}</div>`).join('')}
        ${s.notes?.length ? `<div class="log-notes">${s.notes.map((n) => `<div class="note-line">📝 ${n.exName ? `<b>${esc(n.exName)}</b> ` : ''}${esc(n.text)}<button class="x" data-act="note-del" data-sid="${i}" data-nid="${n.id}" aria-label="메모 삭제">✕</button></div>`).join('')}</div>` : ''}
        <button class="btn tiny" data-act="note-past" data-i="${i}">📝 메모 추가</button>
        <button class="btn tiny danger" data-act="del-session" data-i="${i}">이 기록 삭제</button>
      </details>`).join('')}`;
}

/* ----- AI 트레이너 ----- */
function keyForm() {
  return `<p class="muted small">키는 이 기기 브라우저에만 저장되고 Anthropic API로만 보내져요. 쓴 만큼 요금이 나오니 <a href="https://console.anthropic.com/settings/limits" target="_blank" rel="noopener">콘솔</a>에서 월 사용 한도를 걸어 두세요.</p>
    <div class="row-inline"><input id="key" type="password" autocomplete="off" placeholder="${S.apiKey ? '저장됨 (바꾸려면 새 키 입력)' : 'sk-ant-...'}">
    <button class="btn" data-act="save-key">저장</button>${S.apiKey ? '<button class="btn danger" data-act="del-key">삭제</button>' : ''}</div>`;
}

// 다니는 헬스장에 있는 기구·머신 목록 (프로그램 추천받기에 씀)
function gymSection() {
  const g = S.profile.gym || [];
  return `<section class="card"><h3>내 헬스장 기구</h3>
    <p class="muted small">헬스장에 있는 머신 이름을 틈틈이 적어 두세요(한 줄에 하나). 덤벨·바벨·케틀벨·스미스머신도 있으면 적어 주세요. 프로그램 추천받기 때 이 목록에서만 골라요. 프로그램에 넣은 종목은 자동으로 추가돼요.</p>
    <textarea id="gym" rows="${Math.min(12, Math.max(4, g.length + 1))}" placeholder="예:\n해머 스트렝스 로우\n시티드 레그컬\n덤벨 (2~40kg)\n스미스머신">${esc(g.join('\n'))}</textarea>
    <button class="btn" id="gym-save">저장 (${g.length}개)</button></section>`;
}
const addToGym = (names) => { S.profile.gym = [...new Set([...(S.profile.gym || []), ...names])]; };
// 프로그램에서 빼기: 기록·무게는 그대로 따로 보관하고 헬스장 기구 목록에도 남겨서 '다른 걸로 바꾸기' 대체 운동으로 씀
function benchExercise(day, xi) {
  const [ex] = day.exercises.splice(xi, 1); if (!ex) return;
  ex.benched = true; delete ex.addedAt;
  (S.program.extra ||= []).push(ex); addToGym([ex.name]);
}

function viewCoach() {
  if (!S.apiKey) return `<header class="top"><h2>✨ AI 트레이너</h2></header>
    <div class="card"><p>AI 트레이너는 Claude가 퍼스널 트레이너처럼 일해요. 종목 이름만 넣으면 <b>기구·세트·횟수·시작 무게·순서</b>를 정하고, <b>운동 시작할 때 지난 기록을 보고 오늘 무게·세트·횟수</b>를 정해 주고, 전체 흐름을 검토해 처방 조정과 디로드 시점을 제안해요. 규칙 엔진은 키 없이도 항상 동작합니다.</p>
    <p>쓰려면 <b>Anthropic API 키</b>가 필요해요. <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">Anthropic 콘솔</a>에서 키를 만든 뒤 여기에 넣어 주세요.</p>
    ${keyForm()}</div>${gymSection()}`;
  const r = S.state.lastReview;
  const exName = (id) => { for (const d of S.program.days) for (const e of d.exercises) if (e.id === id) return e.name; return null; };
  const FIELD = { weight: '무게(kg)', sets: '세트', repMin: '최소 횟수', repMax: '최대 횟수', rpe: '강도(10=한계, 8=1~2회 남김)', inc: '증량 단위(kg)', rest: '휴식(초)' };
  const draft = S.state.draftProgram;
  return `
    <header class="top"><h2>✨ AI 트레이너</h2><button class="btn tiny" data-act="criteria">판단 기준</button></header>
    <section class="card">
      <label class="checkline"><input type="checkbox" id="ai-auto" ${S.state.aiAuto ? 'checked' : ''}> 운동 시작할 때 AI가 오늘 무게를 확인 <small class="muted">(시작할 때마다 1회 호출)</small></label>
    </section>
    ${gymSection()}
    <section class="card">
      <h3>최근 기록 전체 검토</h3>
      <p class="muted small">최근 16회 기록과 지금 프로그램을 보고 처방 조정, 디로드 여부를 알려 줘요.</p>
      <textarea id="q" rows="2" placeholder="궁금한 점(선택): 예) 벤치가 3주째 그대로예요 / 어깨가 살짝 불편해요"></textarea>
      <button class="btn primary" data-act="review" ${S.busy ? 'disabled' : ''}>${S.busy === 'review' ? '검토 중… (최대 1분)' : '검토받기'}</button>
      ${r ? `<div class="review">
        <p class="muted small">${dateTxt(r.at)} 검토</p>
        <p>${esc(r.summary)}</p>
        ${r.deloadRecommended ? '<div class="notice warn">AI가 다음 한 주 디로드를 권해요. <button class="btn small primary" data-act="start-deload">디로드 시작</button></div>' : ''}
        ${r.adjustments.length ? `<h4>제안된 변경</h4>${r.adjustments.map((a, i) => {
          const n = exName(a.exerciseId);
          return n ? `<label class="adj ${a.applied ? 'applied' : ''}"><input type="checkbox" data-adj="${i}" ${a.applied ? 'disabled checked' : 'checked'}>
            <span><b>${esc(n)}</b> ${FIELD[a.field] || a.field} → <b>${a.value}</b><small>${esc(a.reason)}</small></span></label>` : '';
        }).join('')}${r.adjustments.some((a) => !a.applied) ? '<button class="btn" data-act="apply-adj">선택한 변경 적용</button>' : ''}` : '<p class="muted small">지금 처방을 그대로 유지하면 된대요.</p>'}
        ${r.tips?.length ? `<h4>조언</h4><ul>${r.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      </div>` : ''}
    </section>
    <section class="card" id="ai-program">
      <h3>프로그램 추천받기</h3>
      <p class="muted small">${(S.profile.gym || []).length ? `위 헬스장 기구 ${S.profile.gym.length}개 중에서` : '헬스장 기구 목록이 없으면 흔한 머신으로'} 종목·순서·무게·횟수를 추천해요. 운동일 구성(이름·목표)은 그대로 두고, 마음에 들 때만 바꿔요.</p>
      <textarea id="req" rows="2" placeholder="예: 등 운동은 머신 위주로, 하체 날 단측 운동 하나 더"></textarea>
      <button class="btn" data-act="gen" ${S.busy ? 'disabled' : ''}>${S.busy === 'gen' ? 'AI가 짜는 중… (최대 1~2분)' : '추천받기'}</button>
      ${draft ? `<div class="draft"><h4>${esc(draft.name)}</h4><p class="small">${esc(draft.notes)}</p>
        ${draft.days.map((d) => `<div class="draft-day"><b>${esc(d.name)}</b> <span class="goal-tag">${GOALS[d.goal]?.label || ''}</span><ul>${d.exercises.map((e) => `<li>${esc(e.name)} (${eqLabel(e.eq)}) — ${e.sets}×${e.repMin}–${e.repMax} ${effortTxt(e.rpe)}${e.weight != null ? ` · ${kg(e.weight)}` : ''}</li>`).join('')}</ul></div>`).join('')}
        <div class="btns"><button class="btn" data-act="drop-draft">버리기</button><button class="btn primary" data-act="use-draft">이 프로그램으로 바꾸기</button></div></div>` : ''}
    </section>
    <section class="card"><h3>API 키</h3>${keyForm()}</section>
    <p class="muted small">AI 제안은 참고용이에요. 통증이 있으면 운동을 멈추고 전문가와 상담하세요.</p>`;
}

async function runReview(question) {
  if (!S.sessions.length) return toast('먼저 운동을 한 번 기록해 주세요');
  S.busy = 'review'; render();
  try {
    const out = await reviewTraining({ apiKey: S.apiKey, profile: S.profile, program: S.program, sessions: S.sessions, question, notes: notesForAi() });
    S.state.lastReview = { ...out, at: new Date().toISOString() }; persist();
  } catch (err) { toast(err.message); }
  S.busy = null; render();
}

async function runGenerate(request) {
  S.busy = 'gen'; render();
  try {
    const out = await generateProgram({ apiKey: S.apiKey, profile: S.profile, request, program: S.program });
    S.state.draftProgram = programFromAi(out, S.program); persist();
  } catch (err) { toast(err.message); }
  S.busy = null; render();
}

/* ----- 설정 ----- */
function viewSettings() {
  return `
    <header class="top"><h2>설정</h2></header>
    <form id="settings-form" class="card"><h3>나에 대해</h3>${profileForm(S.profile)}
      <p class="muted small">운동일마다 목표는 프로그램 탭에서 따로 바꿔요.</p>
      <button class="btn primary">저장</button></form>
    <section class="card"><h3>디로드</h3>
      <p class="muted small">${LEVELS[S.profile.level].label}는 약 ${LEVELS[S.profile.level].deloadEvery}주마다 권해요. 지금까지 ${S.state.sessionsSinceDeload || 0}회 운동.</p>
      ${S.state.deloadLeft ? '<button class="btn" data-act="end-deload">디로드 끝내기</button>' : `<button class="btn" data-act="start-deload">지금 디로드 시작 (${S.profile.days}회)</button>`}</section>
    <section class="card"><h3>⌚ 갤럭시 워치</h3>
      <label class="checkline"><input type="checkbox" id="watch-remind" ${S.state.watchRemind !== false ? 'checked' : ''}> 운동 시작·끝낼 때 "워치도 시작/종료하세요" 알려 주기</label>
      <label class="checkline"><input type="checkbox" id="rest-notify" ${S.state.restNotify && notifyOk() ? 'checked' : ''}> 휴식이 끝나면 알림 보내기 (워치가 진동해요)</label>
      <p class="muted small">휴식 알림이 워치로 오게 하려면 폰의 <b>Galaxy Wearable</b> 앱 → <b>워치 설정 → 알림</b>에서 ① 이 앱을 연 브라우저(크롬 등)를 켜고 ② <b>"폰 사용 중에도 알림 표시"</b>를 켜 주세요. 이 앱은 운동 중에 화면을 켜 두기 때문에 이걸 안 켜면 워치로 안 넘어가요.</p>
      <button class="btn" data-act="test-notify">🔔 알림 시험 (5초 뒤)</button></section>
    <section class="card"><h3>웜업 세트</h3>
      <label class="checkline"><input type="checkbox" id="warm-auto" ${S.state.warmups !== false ? 'checked' : ''}> 운동 시작할 때 웜업 세트 자동으로 넣기</label>
      <p class="muted small">그날 첫 복합운동은 작업 무게의 50%×10 → 70%×6 (근력 목표면 85%×3 추가), 새 부위로 넘어갈 때 첫 복합운동은 60%×6 한 세트. 고립운동과 10kg 미만은 생략. 웜업은 증량 판단·볼륨에서 빠져요.</p></section>
    <section class="card"><h3>지난 기록</h3>
      <p class="muted small">다른 앱에 적어 둔 ${PAST.length}회(${PAST.map((p) => `${new Date(p.date).getMonth() + 1}/${new Date(p.date).getDate()} ${p.day}`).join(', ')}). ${pastLeft().length ? '아직 안 가져왔어요.' : '가져왔어요.'}</p>
      ${pastLeft().length ? '<button class="btn" data-act="import-past">지난 기록 가져오기</button>' : ''}</section>
    <section class="card"><h3>백업</h3>
      <p class="muted small">기록은 이 기기에만 있어요. 폰을 바꿀 땐 예전 폰에서 <b>공유하기</b>(카톡·메일로 파일 보내기)나 <b>복사하기</b>를 하고, 새 폰에서 <b>불러오기</b>를 하세요. 프로그램·기록·메모가 옮겨져요(AI 키는 새 폰에서 다시 넣어요).</p>
      <div class="btns"><button class="btn" data-act="export">📤 공유하기</button><button class="btn" data-act="copy-backup">📋 복사하기</button></div>
      <div class="btns"><label class="btn">📥 파일 불러오기<input type="file" id="import" hidden style="display:none"></label><button class="btn" data-act="paste-backup">📥 붙여넣어 불러오기</button></div>
      <button class="btn link danger" data-act="reset">모든 데이터 지우기</button></section>
    <p class="muted small center">운동 코치 v34 · 오프라인에서도 기록과 증량 계산이 돼요</p>`;
}

/* ---------- 이벤트 ---------- */
function afterRender() {
  const sf = $('#settings-form');
  if (sf) sf.onsubmit = (e) => { e.preventDefault(); S.profile = readProfile(sf); persist(); toast('저장했어요'); render(); };
  const he = $('#hist-ex');
  if (he) he.onchange = () => { S.histEx = he.value; render(); };
  const auto = $('#ai-auto');
  if (auto) auto.onchange = () => { S.state.aiAuto = auto.checked; persist(); };
  const gs = $('#gym-save');
  if (gs) gs.onclick = () => {
    S.profile.gym = [...new Set($('#gym').value.split(/\n|,/).map((x) => x.trim()).filter(Boolean))];
    persist(); toast(`헬스장 기구 ${S.profile.gym.length}개 저장`); render();
  };
  const wr = $('#watch-remind');
  if (wr) wr.onchange = () => { S.state.watchRemind = wr.checked; persist(); };
  const rn = $('#rest-notify');
  if (rn) rn.onchange = async () => {
    const ok = rn.checked ? await askNotify() : false;
    S.state.restNotify = rn.checked && ok; rn.checked = S.state.restNotify; persist();
    if (S.state.restNotify) toast('휴식이 끝나면 알림을 보낼게요');
  };
  const warm = $('#warm-auto');
  if (warm) warm.onchange = () => { S.state.warmups = warm.checked; persist(); };
  bindImport();
  const chart = $('.chart');
  if (chart) {
    const tip = chart.querySelector('.tip');
    const pts = exerciseSeries().get(S.histEx).pts;
    chart.querySelectorAll('.pt').forEach((g) => {
      const show = () => {
        const p = pts[g.dataset.i];
        chart.querySelectorAll('.pt').forEach((o) => o.classList.toggle('on', o === g));
        tip.hidden = false; tip.innerHTML = `<b>${dateTxt(p.date)}</b> · ${esc(p.top)} · 추정 1RM <b>${p.e1rm}kg</b>`;
      };
      g.addEventListener('pointerenter', show); g.addEventListener('click', show);
    });
  }
}

app.addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab],[data-act]');
  if (!t) return;
  if (t.dataset.tab) { S.tab = t.dataset.tab; render(); window.scrollTo(0, 0); return; }
  const act = t.dataset.act;
  const exEl = t.closest('[data-ei]');
  const dayEl = t.closest('[data-di]');
  switch (act) {
    case 'criteria': showCriteria(); break;
    case 'flow-start': unlockAudio(); setFlow({ step: 'parts', parts: suggestParts(), mode: null, request: '', plan: null, saveDefault: false }); break;
    case 'flow-cancel': setFlow(null); break;
    case 'flow-part': { const f = flow(); const id = t.dataset.id; f.parts = f.parts.includes(id) ? f.parts.filter((x) => x !== id) : [...f.parts, id]; persist(); render(); break; }
    case 'flow-next': flow().step = 'mode'; setFlow(flow()); break;
    case 'flow-back': { const f = flow(); f.step = f.step === 'plan' ? 'mode' : 'parts'; f.plan = null; setFlow(f); break; }
    case 'flow-mode': { const f = flow(); f.mode = t.dataset.v; f.request = $('#flow-req')?.value.trim() || ''; makePlan(); break; }
    case 'flow-retry': makePlan(); break;
    case 'flow-engine': makePlan(true); break;
    case 'plan-del': flow().plan.items.splice(Number(t.dataset.i), 1); persist(); render(); break;
    case 'plan-add': addToPlan(); break;
    case 'later': { const cur = S.state.current; const ei = Number(exEl.dataset.ei); const [e] = cur.entries.splice(ei, 1); cur.entries.push(e); persist(); render(); toast(`${e.name}은(는) 맨 뒤로 옮겼어요`); break; }
    case 'swap': swapExercise(Number(exEl.dataset.ei)); break;
    case 'sess-add': addToSession(); break;
    case 'sess-del': { const cur = S.state.current; const ei = Number(exEl.dataset.ei); const e = cur.entries[ei];
      const done = e.sets.some((x) => x.done && !x.warmup);
      if (!confirm(done ? `${e.name}을(를) 오늘 운동에서 삭제할까요? 이미 한 세트 기록도 같이 지워져요.` : `${e.name}을(를) 오늘 운동에서 삭제할까요?`)) break;
      cur.entries.splice(ei, 1); persist(); render(); toast(`${e.name} 삭제했어요`); break; }
    case 'note-ex': { const cur = S.state.current; const e = cur.entries[Number(exEl.dataset.ei)];
      noteModal(`${e.name} 메모`, '이 종목에 대한 메모예요. 다음에 이 종목을 할 때 AI가 읽어요.', (text) => { (cur.notes ||= []).push({ id: uid(), t: new Date().toISOString(), exId: e.exId, exName: e.name, text }); persist(); render(); }); break; }
    case 'note-day': { const cur = S.state.current;
      noteModal('오늘 메모', '운동 전체에 대한 메모예요. 다음 운동 때 AI가 읽어요.', (text) => { (cur.notes ||= []).push({ id: uid(), t: new Date().toISOString(), text }); persist(); render(); }); break; }
    case 'note-past': { const s = S.sessions[Number(t.dataset.i)];
      noteModal(`${dateTxt(s.date)} ${s.dayName} 메모`, '이 운동에 대한 메모예요. 다음 운동 때 AI가 읽어요.', (text) => { (s.notes ||= []).push({ id: uid(), t: new Date().toISOString(), text }); persist(); render(); }); break; }
    case 'note-del': { if (!confirm('이 메모를 지울까요?')) break;
      const s = t.dataset.sid != null ? S.sessions[Number(t.dataset.sid)] : S.state.current;
      if (s?.notes) s.notes = s.notes.filter((n) => n.id !== t.dataset.nid); persist(); render(); break; }
    case 'flow-go': { const f = flow(); f.saveDefault = !!$('#flow-save')?.checked; startFromPlan(); break; }
    case 'feel': S.state.feeling = S.state.feeling === t.dataset.v ? '' : t.dataset.v; persist(); render(); break;
    case 'start': unlockAudio(); startSession(); break;
    case 'ai-retry': askAiToday(); break;
    case 'apply-ai': { flushInputs(); applyAi(S.state.current.entries[Number(exEl.dataset.ei)]); persist(); render(); break; }
    case 'toggle-set': {
      unlockAudio(); flushInputs();
      const ei = Number(exEl.dataset.ei), si = Number(t.closest('[data-si]').dataset.si);
      const entry = S.state.current.entries[ei]; const s = entry.sets[si];
      if (!s.done && String(s.w ?? '').trim() === '') return toast('무게를 적어 주세요');
      s.done = !s.done; entry.touched = true; persist(); render();
      if (s.done) startTimer(s.warmup ? 60 : entry.plan.rest);
      break;
    }
    case 'set-feel': {
      flushInputs();
      const entry = S.state.current.entries[Number(exEl.dataset.ei)];
      const si = Number(t.closest('[data-si]').dataset.si); const s = entry.sets[si]; const v = t.dataset.v;
      if (s.feel === v) { s.feel = ''; s.rpe = ''; persist(); render(); break; }
      if (!s.done && String(s.w ?? '').trim() === '') return toast('무게를 적어 주세요');
      // 느낌을 누르면 그 세트는 끝난 것으로 보고, 남은 세트를 바로 조정 (세트마다 한 번만)
      unlockAudio();
      const wasDone = s.done;
      s.feel = v; s.rpe = feelToRpe(v, entry.plan.rpe); s.done = true; entry.touched = true;
      let msg = '';
      if (!s.adjusted) { msg = adjustNext({ eq: entry.eq, ...entry.plan }, entry.sets, si, v); s.adjusted = true; }
      persist(); render();
      // 쉬는 시간: 힘듦이면 30초 더, 쉬움이면 15초 덜
      const rest = v === 'heavy' ? entry.plan.rest + 30 : v === 'light' ? Math.max(30, entry.plan.rest - 15) : entry.plan.rest;
      if (!wasDone) startTimer(rest);
      if (msg || v === 'heavy') toast([msg, v === 'heavy' ? '30초 더 쉬어요' : ''].filter(Boolean).join(' · '));
      break;
    }
    case 'add-set': {
      flushInputs();
      const entry = S.state.current.entries[Number(exEl.dataset.ei)]; const last = workOf(entry).at(-1) || { w: '', reps: entry.plan.repMin };
      entry.sets.push({ w: last.w, reps: last.reps, rpe: '', feel: '', done: false }); persist(); render(); break;
    }
    case 'add-warm': {
      flushInputs();
      const entry = S.state.current.entries[Number(exEl.dataset.ei)];
      const w = Number(workOf(entry).find((s) => !s.done)?.w) || Number(entry.plan.weight) || 0;
      const warm = warmupSets({ eq: entry.eq, ...entry.plan }, w, 'full', entry.goal || S.state.current.dayGoal);
      if (!warm.length) { toast(w ? '무게가 가벼워서 웜업 없이 바로 해도 돼요' : '먼저 작업 무게를 적어 주세요'); break; }
      entry.wu = 'full'; entry.sets = [...warm, ...entry.sets]; persist(); render(); break;
    }
    case 'import-past': importPast(true); break;
    case 'rest': unlockAudio(); startTimer(Number(t.dataset.sec)); break;
    case 'finish': finishSession(); break;
    case 'test-notify': askNotify().then((ok) => { if (!ok) return; toast('5초 뒤에 알림이 와요. 워치를 보세요'); setTimeout(() => notify('알림 시험 ⌚', '워치가 울리면 준비 끝!'), 5000); }); break;
    case 'cancel-session': if (confirm('이번 운동 기록을 버릴까요?')) { S.state.current = null; persist(); stopTimer(); keepAwake(false); render(); } break;
    case 'start-deload': S.state.deloadLeft = Number(S.profile.days) || 3; persist(); toast('디로드 주간 시작'); render(); break;
    case 'skip-deload': S.state.sessionsSinceDeload = Math.max(0, (S.state.sessionsSinceDeload || 0) - Number(S.profile.days)); persist(); render(); break;
    case 'end-deload': S.state.deloadLeft = 0; S.state.sessionsSinceDeload = 0; persist(); render(); break;
    case 'edit-day': editDay(Number(dayEl.dataset.di)); break;
    case 'edit-ex': editExercise(Number(dayEl.dataset.di), Number(t.dataset.xi)); break;
    case 'add-ex': editExercise(Number(dayEl.dataset.di), null); break;
    case 'del-ex': { const d = S.program.days[Number(dayEl.dataset.di)]; const xi = Number(t.dataset.xi); const ex = d.exercises[xi];
      if (!confirm(`${ex.name}을(를) ${d.name} 프로그램에서 뺄까요? (기록과 무게는 남고, 헬스장 기구로 남아 대체 운동으로 나와요)`)) break;
      benchExercise(d, xi); persist(); render(); toast(`${ex.name} 뺐어요 · 대체 운동으로 남겨 뒀어요`); break; }
    case 'order-day': reorderDay(S.program.days[Number(dayEl.dataset.di)].id); break;
    case 'undo-order': undoOrder(S.program.days[Number(dayEl.dataset.di)].id); break;
    case 'add-day': S.program.days.push({ id: uid(), name: `부위 ${S.program.days.length + 1}`, goal: S.profile.goal, memo: '', exercises: [] }); persist(); render(); break;
    case 'regen-template':
      if (confirm('분할을 다시 고를까요? 지금 프로그램의 종목·무게 설정은 사라져요. (기록은 남아요)')) { S.program = null; persist(); render(); }
      break;
    case 'go-ai-program': S.tab = 'coach'; render(); $('#ai-program')?.scrollIntoView(); break;
    case 'review': runReview($('#q').value.trim()); break;
    case 'apply-adj': {
      const r = S.state.lastReview; let n = 0;
      document.querySelectorAll('[data-adj]').forEach((cb) => {
        const a = r.adjustments[cb.dataset.adj]; if (!cb.checked || a.applied) return;
        for (const d of S.program.days) for (const ex of d.exercises) if (ex.id === a.exerciseId) {
          ex[a.field] = a.field === 'weight' ? roundTo(a.value, 0.25) : a.value;
          if (ex.repMax < ex.repMin) ex.repMax = ex.repMin;
          a.applied = true; n++;
        }
      });
      persist(); toast(`${n}개 적용했어요`); render(); break;
    }
    case 'gen': runGenerate($('#req').value.trim()); break;
    case 'drop-draft': S.state.draftProgram = null; persist(); render(); break;
    case 'use-draft': S.state.draftProgram.extra = [...(S.program.extra || []), ...S.program.days.flatMap((d) => d.exercises)].filter((x) => !S.state.draftProgram.days.some((d) => d.exercises.some((y) => y.id === x.id))); S.state.flow = null; S.program = S.state.draftProgram; S.state.draftProgram = null; S.state.selectedDayId = null; persist(); S.tab = 'program'; render(); toast('새 프로그램으로 바꿨어요'); break;
    case 'del-session': if (confirm('이 기록을 삭제할까요? (이미 반영된 무게는 그대로예요)')) { S.sessions.splice(Number(t.dataset.i), 1); persist(); render(); } break;
    case 'save-key': { const k = $('#key').value.trim(); if (!k) return; setApiKey(k); toast('키를 저장했어요'); render(); break; }
    case 'del-key': setApiKey(''); toast('키를 지웠어요'); render(); break;
    case 'export': shareBackup(); break;
    case 'copy-backup': copyBackup(); break;
    case 'paste-backup': pasteBackup(); break;
    case 'reset':
      if (confirm('프로필, 프로그램, 모든 기록을 지울까요? 되돌릴 수 없어요.')) {
        for (const k of ['profile', 'program', 'sessions', 'state']) localStorage.removeItem(K + k);
        location.reload();
      }
      break;
  }
});

// 칠 때마다 세트 값 저장
app.addEventListener('input', (e) => {
  const f = e.target.dataset.f; if (!f || !S.state.current) return;
  const ei = Number(e.target.closest('[data-ei]')?.dataset.ei), si = Number(e.target.closest('[data-si]')?.dataset.si);
  const s = S.state.current.entries[ei]?.sets[si]; if (s) s[f] = e.target.value;
});

// 세트 입력: 값만 저장(키보드 유지). 1세트 무게를 바꾸면 아직 안 한 뒷세트도 따라감
app.addEventListener('change', (e) => {
  const f = e.target.dataset.f; if (!f || !S.state.current) return;
  const ei = Number(e.target.closest('[data-ei]').dataset.ei), si = Number(e.target.closest('[data-si]').dataset.si);
  const entry = S.state.current.entries[ei];
  entry.sets[si][f] = e.target.value;
  if (f === 'w') {
    entry.touched = true;
    entry.sets.forEach((s, i) => {
      if (i > si && !s.done && !s.warmup && !entry.sets[si].warmup) { s.w = e.target.value; const inp = document.querySelector(`[data-ei="${ei}"] [data-si="${i}"] [data-f="w"]`); if (inp) inp.value = e.target.value; }
    });
  }
  persist();
});

// 예전 버전 데이터 이어받기: 운동일 목표·메모, 종목 메모
if (S.program) for (const d of S.program.days) { d.goal ||= S.profile?.goal; d.memo ??= ''; for (const ex of d.exercises) ex.memo ??= ''; }
// 한 번만: 원판 머신은 한쪽 2.5kg씩 / 5의 배수가 아닌 핀 머신 무게(47, 26 등)는 7kg 스택 + 2.5kg 추가판 2개로 봄
// 한 번만: 사용자가 머신 위주로 하겠다고 해서 덤벨 레터럴 레이즈를 뺌
if (S.program && !S.state.migNoLateral) {
  for (const d of S.program.days) d.exercises = d.exercises.filter((x) => normName(x.name) !== normName('덤벨 레터럴 레이즈'));
  S.state.removedNames = [...new Set([...(S.state.removedNames || []), normName('덤벨 레터럴 레이즈')])];
  S.state.migNoLateral = true; persist();
}
if (S.program && S.profile && !S.profile.gym) { addToGym(S.program.days.flatMap((d) => d.exercises.map((x) => x.name))); persist(); }
// 한 번만: '가슴+어깨'를 가슴 / 어깨 두 부위로 나눔 (그날 부위를 골라서 하게)
if (S.program && !S.state.migParts) {
  const days = S.program.days;
  const i = days.findIndex((d) => /가슴/.test(d.name) && /어깨/.test(d.name));
  if (i >= 0) {
    const d = days[i];
    const sh = d.exercises.filter((x) => regionOf(x) === 'shoulder');
    d.name = '가슴'; d.exercises = d.exercises.filter((x) => !sh.includes(x)); d.orderNote = ''; d.orderReasons = {}; d.prevOrder = null;
    if (!days.some((x) => normName(x.name) === '어깨')) days.splice(i + 1, 0, { id: uid(), name: '어깨', goal: d.goal, memo: '', exercises: sh });
    else days.find((x) => normName(x.name) === '어깨').exercises.push(...sh);
  }
  S.state.migParts = true; persist();
}
// 한 번만: 가져온 지난 기록의 판단을 지금 규칙으로 다시 계산 (이 앱에서 그 뒤에 한 기록이 없는 종목만)
if (S.program && !S.state.migRedecide) {
  for (const s of [...S.sessions].filter((x) => x.imported).sort((a, b) => (a.date < b.date ? -1 : 1))) {
    for (const e of s.entries) {
      const ex = findEx(e.exId); if (!ex || !workSets(e.sets).length) continue;
      if (S.sessions.some((o) => !o.imported && o.entries.some((x) => x.exId === ex.id))) continue;
      if (e.sets.every((x) => x.warmup || !Number(x.w))) continue;
      const d = decide({ ...ex, failStreak: 0 }, e.sets); e.decision = d;
      ex.weight = d.nextWeight; ex.failStreak = 0;
    }
  }
  S.state.migRedecide = true; persist();
}
// 한 번만: 이두 / 삼두 부위 추가 (다른 부위에 있던 팔 운동은 옮김)
if (S.program && !S.state.migArms) {
  for (const [r, name] of [['biceps', '이두'], ['triceps', '삼두']]) {
    let d = S.program.days.find((x) => normName(x.name) === name);
    if (!d) { d = { id: uid(), name, goal: 'hypertrophy', memo: '', exercises: [] }; S.program.days.push(d); }
    for (const o of S.program.days) if (o !== d) { const mv = o.exercises.filter((x) => regionOf(x) === r); if (mv.length) { o.exercises = o.exercises.filter((x) => !mv.includes(x)); d.exercises.push(...mv); } }
  }
  S.state.migArms = true; persist();
}
if (S.program && !S.state.migWeights) {
  for (const d of S.program.days) for (const ex of d.exercises) {
    if (ex.eq === 'plate' && ex.inc === 5) ex.inc = 2.5;
    const w = Number(ex.weight);
    if (ex.eq === 'machine' && !ex.stack && w > 0 && w % 5 !== 0 && [0, 2.5, 5].includes(Math.round((w % 7) * 10) / 10)) { ex.stack = 7; ex.addOn = 2; ex.inc = 7; }
  }
  S.state.migWeights = true; persist();
}
// 사용자가 알려 줌: MTS 원 암 로우는 원판 머신(한쪽), 시티드 케이블 로우는 핀 꽂는 머신
if (S.program && !S.state.migEq2) {
  const fix = (x) => {
    const n = normName(x.name);
    if (/mts원암로우/.test(n)) { x.eq = 'plate'; x.inc = 2.5; x.stack = null; x.addOn = 0; }
    else if (/^시티드케이블로우$/.test(n)) { x.eq = 'machine'; }
  };
  for (const ex of [...S.program.days.flatMap((d) => d.exercises), ...(S.program.extra || [])]) fix(ex);
  for (const s of [...S.sessions, ...(S.state.current ? [S.state.current] : [])]) for (const e of s.entries) {
    const n = normName(e.name);
    if (/mts원암로우/.test(n)) { e.eq = 'plate'; if (e.plan) { e.plan.inc = 2.5; e.plan.stack = null; e.plan.addOn = 0; } }
    else if (/^시티드케이블로우$/.test(n)) e.eq = 'machine';
  }
  S.state.migEq2 = true; persist();
}
// 사용자 확인(12/16): 12/6 기록의 해머 벤치·인클라인·숄더 프레스 무게는 양쪽 합계였음 → 한 번만 한쪽 무게(반)로
{
  const isHalf = (name) => ['해머벤치프레스', '인클라인체스트프레스', '숄더프레스'].includes(normName(name).replace(/^해머스트렝스|^해머(?!벤치)/, ''));
  const s126 = S.sessions.find((s) => s.id === 'past-2026-12-06');
  const bench = s126?.entries.find((e) => normName(e.name) === '해머벤치프레스');
  if (bench && bench.sets.some((x) => !x.warmup && Number(x.w) === 40)) {
    const half = (w) => (Number(w) > 0 ? Math.round(Number(w) / 2 * 2) / 2 : w);
    for (const e of s126.entries) if (isHalf(e.name)) for (const x of e.sets) x.w = half(x.w);
    for (const ex of allExercises()) if (isHalf(ex.name) && ex.weight > 0) { ex.weight = half(ex.weight); ex.failStreak = 0; }
    // 지금 받아 둔 오늘 프로그램이나 진행 중인 운동도 같이
    for (const it of (S.state.flow?.plan?.items || [])) {
      const nm = it.name || findEx(it.exId)?.name || '';
      if (isHalf(nm) && it.weight > 0) { it.weight = half(it.weight); it.reason = `${it.reason || ''} (지난 기록이 양쪽 합계였던 걸 고쳐서 한쪽 ${it.weight}kg로 바꿨어요)`; }
    }
    for (const e of (S.state.current?.entries || [])) {
      if (!isHalf(e.name)) continue;
      const old = e.ai?.weight ?? e.plan?.weight;
      if (e.ai?.weight > 0) e.ai.weight = half(e.ai.weight);
      if (e.plan?.weight > 0) e.plan.weight = half(e.plan.weight);
      for (const x of e.sets) if (!x.done && Number(x.w) > 0 && (Number(x.w) === Number(old) || x.warmup)) x.w = half(x.w);
    }
    persist();
  }
}
// 사용자가 알려 줌(12/17): 벤트 오버 레터럴 레이즈 머신도 원판 머신(한쪽)
if (S.program && !S.state.migEq3) {
  const isIt = (x) => normName(x.name) === '벤트오버레터럴레이즈머신';
  for (const x of [...S.program.days.flatMap((d) => d.exercises), ...(S.program.extra || [])]) if (isIt(x)) { x.eq = 'plate'; x.inc = 2.5; x.stack = null; x.addOn = 0; }
  for (const s of [...S.sessions, ...(S.state.current ? [S.state.current] : [])]) for (const e of s.entries) if (isIt(e)) { e.eq = 'plate'; if (e.plan) { e.plan.inc = 2.5; e.plan.stack = null; e.plan.addOn = 0; } }
  S.state.migEq3 = true; persist();
}
// 사용자 확인(12/17): 벤트 오버 레터럴 레이즈 머신 기록 무게는 양쪽 합계였음 → 지금까지 기록·처방을 한 번만 반으로
if (S.program && !S.state.migHalfRear) {
  const isIt = (n) => normName(n) === '벤트오버레터럴레이즈머신';
  const half = (w) => (Number(w) > 0 ? Math.round(Number(w)) / 2 : w);
  for (const s of S.sessions) for (const e of s.entries) if (isIt(e.name)) for (const x of e.sets) x.w = half(x.w);
  for (const ex of allExercises()) if (isIt(ex.name) && ex.weight > 0) { ex.weight = half(ex.weight); ex.failStreak = 0; }
  for (const it of (S.state.flow?.plan?.items || [])) if (isIt(it.name || findEx(it.exId)?.name || '') && it.weight > 0) it.weight = half(it.weight);
  for (const e of (S.state.current?.entries || [])) {
    if (!isIt(e.name)) continue;
    const old = e.ai?.weight ?? e.plan?.weight;
    if (e.ai?.weight > 0) e.ai.weight = half(e.ai.weight);
    if (e.plan?.weight > 0) e.plan.weight = half(e.plan.weight);
    for (const x of e.sets) if (!x.done && Number(x.w) > 0 && (Number(x.w) === Number(old) || x.warmup)) x.w = half(x.w);
  }
  S.state.migHalfRear = true; persist();
}
// 사용자 기준(12/17): 근비대 다관절은 8~12회 → 예전 기본값 6~10회로 들어간 종목만 바꿈
if (S.program && !S.state.migReps812) {
  for (const d of S.program.days) if (dayGoal(d, S.profile) === 'hypertrophy') for (const x of d.exercises) if (x.type !== 'isolation' && x.repMin === 6 && x.repMax === 10) { x.repMin = 8; x.repMax = 12; }
  S.state.migReps812 = true; persist();
}
// 사용자 요청(12/19): 등은 무겁게·적은 횟수가 잘 맞았음 → 데드리프트 3~5, 바벨 로우·원 암 덤벨 로우 5~8, 랫 풀다운·시티드 케이블 로우 8~12
if (S.program && !S.state.migBack1) {
  const back = S.program.days.find((d) => normName(d.name) === '등');
  if (back) {
    const now = new Date().toISOString();
    const find = (re) => [...back.exercises, ...(S.program.extra || [])].find((x) => re.test(normName(x.name)));
    const want = [
      ['deadlift', /데드리프트/, '데드리프트', 3, 5, 3, 180],
      ['row', /^바벨로우$/, '바벨 로우', 5, 8, 3, 150],
      ['dbrow', /^원암덤벨로우$/, '원 암 덤벨 로우', 5, 8, 3, 120],
    ];
    want.forEach(([lib, re, name, lo, hi, sets, rest], i) => {
      let ex = find(re);
      if (!ex) {
        ex = makeExercise(lib, S.profile, { name, addedAt: now, memo: lib === 'dbrow' ? '한 팔 기준 · 덤벨 한 개 무게' : '' }, 'hypertrophy');
        back.exercises.splice(i, 0, ex); addToGym([name]);
        S.state.removedNames = (S.state.removedNames || []).filter((x) => x !== normName(name));
      } else if (!back.exercises.includes(ex)) { S.program.extra = S.program.extra.filter((x) => x !== ex); back.exercises.splice(i, 0, ex); }
      Object.assign(ex, { repMin: lo, repMax: hi, sets, rest });
    });
    for (const re of [/^랫풀다운$/, /^시티드케이블로우$/]) { const ex = find(re); if (ex) Object.assign(ex, { repMin: 8, repMax: 12 }); }
    const note = '무거운 무게·적은 횟수가 근성장에 잘 맞았음(사용자 경험). 데드리프트 3~5회, 바벨 로우·원 암 덤벨 로우 5~8회, 랫 풀다운·시티드 케이블 로우 8~12회';
    if (!(back.memo || '').includes('데드리프트 3~5')) back.memo = back.memo ? `${back.memo} / ${note}` : note;
    back.orderNote = ''; back.orderReasons = {};
  }
  S.state.migBack1 = true; persist();
}
// 사용자 요청(12/19): 등의 해머 머신 3개는 프로그램에서 빼고 헬스장 기구(대체 운동)로만
if (S.program && !S.state.migBack2) {
  const back = S.program.days.find((d) => normName(d.name) === '등');
  if (back) for (const re of [/원암프론트랫풀다운/, /mts원암로우/, /원암와이드풀다운/]) {
    const xi = back.exercises.findIndex((x) => re.test(normName(x.name)));
    if (xi >= 0) benchExercise(back, xi);
  }
  // 등에 원래 있던(안 했던) 데드리프트·바벨 로우·원 암 덤벨 로우도 '지난번 그대로'에 나오게
  if (back) { const now = new Date().toISOString(); for (const x of back.exercises) if (/데드리프트|^바벨로우$|^원암덤벨로우$/.test(normName(x.name))) x.addedAt = now; }
  S.state.migBack2 = true; persist();
}
// 사용자 확인(12/19): 레그 프레스 무게는 한쪽이 아니라 양쪽 합계 → 기구를 '원판 머신 · 양쪽 합계'(5kg 단위)로, 무게는 그대로(5kg 단위로 맞춤)
if (S.program && !S.state.migLegTotal) {
  const isIt = (n) => normName(n) === '레그프레스';
  for (const x of [...S.program.days.flatMap((d) => d.exercises), ...(S.program.extra || [])]) if (isIt(x.name)) {
    x.eq = 'plateTotal'; x.inc = 5; x.stack = null; x.addOn = 0;
    if (x.weight > 0 && x.weight % 5) x.weight = Math.floor(x.weight / 5) * 5;
  }
  for (const s of [...S.sessions, ...(S.state.current ? [S.state.current] : [])]) for (const e of s.entries) if (isIt(e.name)) { e.eq = 'plateTotal'; if (e.plan) { e.plan.inc = 5; e.plan.stack = null; e.plan.addOn = 0; } }
  for (const it of (S.state.flow?.plan?.items || [])) if (isIt(it.name || findEx(it.exId)?.name || '') && it.weight % 5) it.weight = Math.floor(it.weight / 5) * 5;
  S.state.migLegTotal = true; persist();
}
// 사용자 헬스장(12/19): 스쿼트·데드리프트만 1.25kg 원판(합계 2.5kg씩), 다른 바벨은 2.5kg 원판뿐(합계 5kg씩)
if (S.program && !S.state.migBarInc) {
  for (const x of [...S.program.days.flatMap((d) => d.exercises), ...(S.program.extra || [])]) {
    if (x.eq !== 'barbell') continue;
    x.inc = /스쿼트|데드/.test(normName(x.name)) ? 2.5 : 5;
    if (x.inc === 5 && x.weight > 0 && x.weight % 5) x.weight = Math.round(x.weight / 5) * 5;
  }
  S.state.migBarInc = true; persist();
}
// 사용자 사진(12/19): 레그 익스텐션 스택은 5·12·19·26…(맨 윗칸 5kg, 한 칸 7kg) + 2.5kg 추가판 2개
// (프로그램을 새로 받아 스택 정보가 없어진 경우에도 다시 채움)
if (S.program) {
  for (const x of [...S.program.days.flatMap((d) => d.exercises), ...(S.program.extra || [])]) if (normName(x.name) === '레그익스텐션' && x.eq === 'machine' && !x.stack) {
    Object.assign(x, { eq: 'machine', stack: 7, base: 5, addOn: 2, addKg: 2.5, inc: 7 });
    if (x.weight > 0) x.weight = floorWeight(x, x.weight + 0.01);
  }
  for (const s of [...S.sessions, ...(S.state.current ? [S.state.current] : [])]) for (const e of s.entries) if (normName(e.name) === '레그익스텐션' && e.plan) Object.assign(e.plan, { stack: 7, base: 5, addOn: 2, addKg: 2.5, inc: 7 });
  if (!S.state.migLegExt) { S.state.migLegExt = true; persist(); }
}
// 진행 중인 운동: AI가 '같은 무게'라 해 놓고 반올림한 무게(47→47.5)를 지난 무게로 되돌림 (아직 안 한 세트만)
for (const e of S.state.current?.entries || []) {
  const w = e.ai && sameW(e.ai.key, findEx(e.exId)); const old = e.ai?.weight;
  if (!w || old === w || !(Math.abs(old - w) < 2.5)) continue;
  e.ai.weight = w; for (const x of e.sets) if (!x.done && !x.warmup && Number(x.w) === old) x.w = w;
  persist();
}
// 사용자 확인(1/2): 펙 플라이 머신도 5·12·19·26…(맨 윗칸 5kg, 한 칸 7kg) + 2.5kg 추가판 2개 → 26, 28.5, 31, 33, 35.5, 38, 40
if (S.program && !S.state.migPecBase) {
  const isIt = (n) => /펙플라이/.test(normName(n));
  for (const x of [...S.program.days.flatMap((d) => d.exercises), ...(S.program.extra || [])]) if (isIt(x.name) && x.eq === 'machine') {
    Object.assign(x, { stack: 7, base: 5, addOn: 2, addKg: 2.5, inc: 7 });
    if (x.weight > 0) x.weight = snapWeight(x, x.weight);
  }
  for (const s of [...S.sessions, ...(S.state.current ? [S.state.current] : [])]) for (const e of s.entries) if (isIt(e.name) && e.plan && e.eq === 'machine') Object.assign(e.plan, { stack: 7, base: 5, addOn: 2, addKg: 2.5, inc: 7 });
  S.state.migPecBase = true; persist();
}
if (S.state.current) keepAwake(true);
render();
// 앱을 완전히 껐다 켜도 휴식 타이머 이어서 (끝난 지 10분 넘었으면 버림)
if (S.state.current && S.state.rest?.end > Date.now() - 600000) startTimer(0, S.state.rest);
else if (S.state.rest) { S.state.rest = null; persist(); }
// 지난 기록은 앱을 열 때 자동으로 한 번 가져옴
if (S.program && !S.state.current && pastLeft().length && !S.state.pastImported) importPast(false);
// 운동 중 화면을 다시 열었는데 AI 확인이 끊겼으면 다시 묻기
if (S.state.current?.ai === 'loading' && S.apiKey) askAiToday();
// 프로그램을 받는 중에 앱을 닫았으면 다시 받기
if (S.state.flow?.plan === 'loading') makePlan();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
