import {
  GOALS, LEVELS, LIBRARY, uid, roundTo, makeExercise, templateProgram,
  decide, suggestReps, deloadPlan, deloadDue, e1rm, sessionVolume,
} from './engine.js';
import { generateProgram, reviewTraining } from './ai.js';

/* ---------- 저장소 ---------- */
const K = 'wk.';
const load = (k, d) => { try { const v = localStorage.getItem(K + k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(K + k, JSON.stringify(v));

const S = {
  profile: load('profile', null),
  program: load('program', null),
  sessions: load('sessions', []), // 최신순
  state: load('state', { nextDay: 0, sessionsSinceDeload: 0, deloadLeft: 0, current: null, lastReview: null, draftProgram: null }),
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
const ACTION = {
  up: { icon: '▲', label: '증량', cls: 'up' }, up2: { icon: '▲▲', label: '크게 증량', cls: 'up' },
  more: { icon: '＋', label: '횟수 늘리기', cls: 'more' }, hold: { icon: '＝', label: '유지', cls: 'hold' },
  down: { icon: '▼', label: '감량', cls: 'down' }, skip: { icon: '·', label: '기록 없음', cls: 'hold' },
};
const RPES = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];
const RPE_HINT = { 6: '4회+ 남음', 7: '3회 남음', 8: '2회 남음', 9: '1회 남음', 10: '한계' };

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

/* ---------- 렌더 ---------- */
const app = $('#app');

function render() {
  if (!S.profile) return renderOnboarding();
  if (!S.program) return renderStartChoice();
  const tabs = [['today', '오늘', '🏋️'], ['program', '프로그램', '📋'], ['history', '기록', '📈'], ['coach', 'AI 코치', '✨'], ['settings', '설정', '⚙️']];
  app.innerHTML = `
    <div class="screen">${({ today: viewToday, program: viewProgram, history: viewHistory, coach: viewCoach, settings: viewSettings })[S.tab]()}</div>
    <nav class="tabs">${tabs.map(([id, label, ic]) => `<button data-tab="${id}" class="${S.tab === id ? 'on' : ''}"><span>${ic}</span>${label}</button>`).join('')}</nav>`;
  afterRender();
}

/* ----- 처음 설정 ----- */
function profileForm(p = {}) {
  const opt = (obj, cur) => Object.entries(obj).map(([k, v]) =>
    `<label class="pick"><input type="radio" name="${obj === GOALS ? 'goal' : 'level'}" value="${k}" ${cur === k ? 'checked' : ''} required><b>${v.label}</b><small>${v.desc}</small></label>`).join('');
  return `
    <fieldset><legend>운동 목적</legend><div class="picks">${opt(GOALS, p.goal || 'hypertrophy')}</div></fieldset>
    <fieldset><legend>운동 수준</legend><div class="picks">${opt(LEVELS, p.level || 'beginner')}</div></fieldset>
    <div class="row2">
      <label>주당 운동 횟수<select name="days">${[2, 3, 4, 5, 6].map((n) => `<option ${Number(p.days || 3) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>1회 운동 시간(분)<input name="minutes" type="number" inputmode="numeric" min="20" max="180" value="${esc(p.minutes || 60)}"></label>
    </div>
    <div class="row2">
      <label>체중(kg, 선택)<input name="bodyweight" type="number" inputmode="decimal" step="0.1" value="${esc(p.bodyweight || '')}"></label>
      <label>성별(선택)<select name="sex"><option value="">선택 안 함</option>${['남성', '여성'].map((s) => `<option ${p.sex === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    </div>
    <label>알고 있는 무게(선택, AI가 시작 무게를 잡을 때 참고)<input name="lifts" placeholder="예: 벤치 60kg×8, 스쿼트 80kg×5" value="${esc(p.lifts || '')}"></label>
    <label>부상·장비·선호(선택)<textarea name="notes" rows="2" placeholder="예: 왼쪽 무릎이 가끔 아파요. 바벨은 랙이 하나뿐">${esc(p.notes || '')}</textarea></label>`;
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
    <p class="lead">목표를 알려 주면 세트·횟수·강도와 <b>언제 무게를 올릴지</b>를 정해 드려요. 기록할수록 정확해집니다.</p>
    <form id="profile-form" class="card">${profileForm()}<button class="btn primary big">다음</button></form>
  </div>`;
  $('#profile-form').onsubmit = (e) => { e.preventDefault(); S.profile = readProfile(e.target); persist(); render(); };
}

function renderStartChoice() {
  app.innerHTML = `<div class="screen onboarding">
    <h1>프로그램 만들기</h1>
    <p class="lead">${GOALS[S.profile.goal].label} · ${LEVELS[S.profile.level].label} · 주 ${S.profile.days}회</p>
    <div class="card choice">
      <h3>기본 프로그램으로 바로 시작</h3>
      <p>목표·수준에 맞춘 검증된 분할과 세트·횟수로 시작해요. 인터넷이 없어도 됩니다.</p>
      <button class="btn primary big" id="use-template">기본 프로그램으로 시작</button>
    </div>
    <div class="card choice">
      <h3>✨ AI가 나에게 맞게 짜기</h3>
      <p>부상, 장비, 선호를 반영해 Claude가 종목과 시작 무게까지 정해 줘요. Anthropic API 키가 필요합니다.</p>
      <label>API 키<input id="start-key" type="password" autocomplete="off" placeholder="sk-ant-..." value="${esc(S.apiKey)}"></label>
      <label>추가 요청(선택)<textarea id="start-req" rows="2" placeholder="예: 어깨가 넓어 보이고 싶어요. 데드리프트는 빼 주세요"></textarea></label>
      <button class="btn big" id="use-ai">AI로 프로그램 짜기</button>
      <p class="muted small" id="ai-status"></p>
    </div>
    <button class="btn link" id="back-profile">← 목표 다시 고르기</button>
  </div>`;
  $('#use-template').onclick = () => { S.program = templateProgram(S.profile); S.tab = 'today'; persist(); render(); };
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

const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
function programFromAi(out, prev) {
  // 이전 프로그램에 같은 이름 종목이 있으면 지금 무게를 이어받음
  const known = new Map();
  for (const d of prev?.days || []) for (const e of d.exercises) if (e.weight != null) known.set(e.name.replace(/\s/g, ''), e.weight);
  return {
    id: uid(), name: out.name, notes: out.notes, source: 'ai', createdAt: new Date().toISOString(),
    days: out.days.map((d) => ({
      id: uid(), name: d.name,
      exercises: d.exercises.map((x) => {
        const repMin = clamp(x.repMin, 1, 50, 8);
        const inc = clamp(x.incrementKg, 0.5, 20, 2.5);
        const start = known.get(x.name.replace(/\s/g, '')) ?? (x.startWeightKg > 0 ? roundTo(x.startWeightKg, inc) : null);
        return makeExercise({ name: x.name, type: x.type, eq: x.equipment, inc }, S.profile, {
          sets: clamp(x.sets, 1, 10, 3), repMin, repMax: Math.max(repMin, clamp(x.repMax, 1, 60, repMin + 4)),
          rpe: roundTo(clamp(x.rpe, 5, 10, 8), 0.5), rest: clamp(x.restSec, 20, 600, 90), inc, weight: start,
        });
      }),
    })),
  };
}

/* ----- 오늘 ----- */
function viewToday() {
  const cur = S.state.current;
  if (cur) return viewSession(cur);
  const p = S.program;
  const di = S.state.nextDay % p.days.length;
  const day = p.days[di];
  const deload = S.state.deloadLeft > 0;
  const due = !deload && deloadDue(S.state, S.profile);
  const last = S.sessions[0];
  return `
    <header class="top"><div><small>${dateTxt(new Date().toISOString())}</small><h2>오늘은 <em>${esc(day.name)}</em></h2></div></header>
    ${due ? `<div class="notice warn">꾸준히 ${S.state.sessionsSinceDeload}회 운동했어요. 피로를 풀고 더 크게 오르도록 <b>디로드 주간</b>(세트 절반, 가볍게)을 권해요.
      <div class="btns"><button class="btn small primary" data-act="start-deload">이번 주 디로드</button><button class="btn small" data-act="skip-deload">나중에</button></div></div>` : ''}
    ${deload ? `<div class="notice">디로드 중 · ${S.state.deloadLeft}회 남음. 세트 절반, RPE 6 정도로 가볍게.</div>` : ''}
    <div class="chips">${p.days.map((d, i) => `<button class="chip ${i === di ? 'on' : ''}" data-act="pick-day" data-i="${i}">${esc(d.name)}</button>`).join('')}</div>
    <div class="card">
      ${day.exercises.map((ex0) => { const ex = deload ? deloadPlan(ex0) : ex0; return `
        <div class="plan-row">
          <div><b>${esc(ex.name)}</b><small>${ex.sets}세트 × ${ex.repMin}–${ex.repMax}회 · RPE ${ex.rpe} · 휴식 ${restTxt(ex.rest)}</small></div>
          <div class="w">${ex.weight == null ? '<span class="tag">무게 찾기</span>' : kg(ex.weight)}</div>
        </div>`; }).join('') || '<p class="muted">종목이 없어요. 프로그램 탭에서 추가하세요.</p>'}
    </div>
    <button class="btn primary big" data-act="start" ${day.exercises.length ? '' : 'disabled'}>운동 시작</button>
    ${last ? `<p class="muted small center">지난 운동: ${dateTxt(last.date)} ${esc(last.dayName)} · 볼륨 ${sessionVolume(last).toLocaleString()}kg</p>` : ''}`;
}

function lastSetsFor(exId) {
  for (const s of S.sessions) { const e = s.entries.find((x) => x.exId === exId); if (e) return e.sets; }
  return null;
}

function startSession() {
  const p = S.program;
  const di = S.state.nextDay % p.days.length;
  const day = p.days[di];
  const deload = S.state.deloadLeft > 0;
  S.state.current = {
    id: uid(), date: new Date().toISOString(), dayIndex: di, dayId: day.id, dayName: day.name, deload,
    entries: day.exercises.map((ex0) => {
      const ex = deload ? deloadPlan(ex0) : ex0;
      const reps = ex.weight == null ? Array(ex.sets).fill(ex.repMin) : suggestReps(ex, lastSetsFor(ex.id));
      return {
        exId: ex.id, name: ex.name,
        plan: { sets: ex.sets, repMin: ex.repMin, repMax: ex.repMax, rpe: ex.rpe, weight: ex.weight, rest: ex.rest },
        sets: reps.map((r) => ({ w: ex.weight ?? '', reps: r, rpe: '', done: false })),
      };
    }),
  };
  persist(); keepAwake(true); render();
}

function viewSession(cur) {
  const doneSets = cur.entries.reduce((a, e) => a + e.sets.filter((s) => s.done).length, 0);
  const allSets = cur.entries.reduce((a, e) => a + e.sets.length, 0);
  return `
    <header class="top"><div><small>${cur.deload ? '디로드 · ' : ''}운동 중</small><h2>${esc(cur.dayName)}</h2></div>
      <div class="progress"><b>${doneSets}</b>/${allSets}세트</div></header>
    <p class="muted small">세트를 마치면 실제 무게·횟수와 RPE(남은 힘)를 고르고 ✓를 누르세요. 휴식 타이머가 시작돼요.</p>
    ${cur.entries.map((e, ei) => `
      <section class="card ex" data-ei="${ei}">
        <div class="ex-head"><h3>${esc(e.name)}</h3>
          <small>목표 ${e.plan.weight == null ? '' : kg(e.plan.weight) + ' · '}${e.plan.repMin}–${e.plan.repMax}회 · RPE ${e.plan.rpe}</small></div>
        ${e.plan.weight == null ? `<p class="hint">처음이라 무게를 찾는 날이에요. 가볍게 몸을 푼 뒤 <b>${e.plan.repMin}~${e.plan.repMax}회를 RPE ${e.plan.rpe}(${RPE_HINT[Math.round(e.plan.rpe)] || ''})</b>로 할 수 있는 무게를 적어 주세요. 다음부터는 앱이 정해 줘요.</p>` : ''}
        <div class="sets">
          <div class="set head"><span>세트</span><span>kg</span><span>횟수</span><span>RPE</span><span></span></div>
          ${e.sets.map((s, si) => `
            <div class="set ${s.done ? 'done' : ''}" data-si="${si}">
              <span class="n">${si + 1}</span>
              <input data-f="w" type="number" inputmode="decimal" step="0.5" min="0" value="${esc(s.w)}" aria-label="무게">
              <input data-f="reps" type="number" inputmode="numeric" min="0" value="${esc(s.reps)}" aria-label="횟수">
              <select data-f="rpe" aria-label="RPE"><option value="">–</option>${RPES.map((r) => `<option ${Number(s.rpe) === r ? 'selected' : ''}>${r}</option>`).join('')}</select>
              <button class="check" data-act="toggle-set" aria-label="세트 완료">✓</button>
            </div>`).join('')}
        </div>
        <div class="ex-foot"><button class="btn tiny" data-act="add-set">+ 세트</button><button class="btn tiny" data-act="rest" data-sec="${e.plan.rest}">휴식 ${restTxt(e.plan.rest)}</button></div>
      </section>`).join('')}
    <label class="card feel">오늘 컨디션
      <select id="feeling"><option value="">선택 안 함</option>${['아주 좋음', '보통', '피곤함', '아픈 곳 있음'].map((f) => `<option ${cur.feeling === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
    <button class="btn primary big" data-act="finish">운동 끝내기</button>
    <button class="btn link danger" data-act="cancel-session">이번 운동 취소</button>`;
}

function finishSession() {
  const cur = S.state.current;
  if (!cur.entries.some((e) => e.sets.some((s) => s.done))) {
    if (!confirm('완료한 세트가 없어요. 기록 없이 끝낼까요?')) return;
    S.state.current = null; persist(); keepAwake(false); render(); return;
  }
  const exById = new Map();
  for (const d of S.program.days) for (const ex of d.exercises) exById.set(ex.id, ex);
  for (const e of cur.entries) {
    const ex = exById.get(e.exId);
    if (!ex) continue;
    const sets = e.sets.map((s) => ({ ...s, w: Number(s.w) || 0, reps: Number(s.reps) || 0, rpe: s.rpe ? Number(s.rpe) : null }));
    e.sets = sets;
    // 무게 찾기 날: 실제 쓴 무게를 기준으로 판단
    const basis = { ...ex, weight: ex.weight ?? null, sets: e.plan.sets };
    const d = decide(basis, sets, { deload: cur.deload });
    if (d.nextWeight == null && sets.some((s) => s.done)) d.nextWeight = sets.find((s) => s.done).w;
    e.decision = d;
    if (d.action !== 'skip') { ex.weight = d.nextWeight; ex.failStreak = d.failStreak; }
  }
  cur.feeling = $('#feeling')?.value || cur.feeling || '';
  cur.finishedAt = new Date().toISOString();
  S.sessions.unshift(cur);
  S.state.current = null;
  S.state.nextDay = (cur.dayIndex + 1) % S.program.days.length;
  if (cur.deload) { S.state.deloadLeft = Math.max(0, S.state.deloadLeft - 1); if (!S.state.deloadLeft) S.state.sessionsSinceDeload = 0; }
  else S.state.sessionsSinceDeload = (S.state.sessionsSinceDeload || 0) + 1;
  persist(); keepAwake(false); stopTimer(); render();
  showSummary(cur);
}

function decisionList(sess) {
  return sess.entries.map((e) => {
    const a = ACTION[e.decision?.action || 'skip'];
    return `<div class="decision ${a.cls}"><div class="d-head"><span class="badge">${a.icon} ${a.label}</span><b>${esc(e.name)}</b>
      <span class="next">다음 ${kg(e.decision?.nextWeight)}</span></div><p>${esc(e.decision?.reason || '')}</p></div>`;
  }).join('');
}

function showSummary(sess) {
  modal(`<h2>수고했어요! 💪</h2>
    <p class="muted">${esc(sess.dayName)} · 볼륨 ${sessionVolume(sess).toLocaleString()}kg · 다음 처방이 프로그램에 반영됐어요.</p>
    <div class="decisions">${decisionList(sess)}</div>
    <div class="btns"><button class="btn" data-close>닫기</button>${S.apiKey ? '<button class="btn primary" data-go-coach>AI 코치 의견 듣기</button>' : ''}</div>`,
  (m, close) => { m.querySelector('[data-go-coach]')?.addEventListener('click', () => { close(); S.tab = 'coach'; render(); runReview(''); }); });
}

/* ----- 휴식 타이머 ----- */
let timer = null;
function startTimer(sec) {
  stopTimer();
  const end = Date.now() + sec * 1000;
  let bar = $('#rest-bar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'rest-bar'; document.body.append(bar); }
  timer = { end, sec };
  const tick = () => {
    if (!timer) return;
    const left = Math.max(0, Math.round((timer.end - Date.now()) / 1000));
    bar.className = left === 0 ? 'go' : '';
    bar.innerHTML = left === 0
      ? `<b>다음 세트!</b><button data-t="close">닫기</button>`
      : `<span>휴식</span><b>${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</b>
         <button data-t="-15">−15</button><button data-t="+15">+15</button><button data-t="close">건너뛰기</button>`;
    if (left === 0 && !timer.rang) { timer.rang = true; ring(); }
    if (left > 0 || !timer.rang) timer.h = setTimeout(tick, 250);
  };
  bar.onclick = (e) => {
    const t = e.target.dataset.t; if (!t || !timer) return;
    if (t === 'close') return stopTimer();
    timer.end += Number(t) * 1000; clearTimeout(timer.h); timer.rang = false; tick();
  };
  tick();
}
function stopTimer() { if (timer) clearTimeout(timer.h); timer = null; $('#rest-bar')?.remove(); }
function ring() {
  navigator.vibrate?.([200, 100, 200]);
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.25].forEach((t) => { const o = ctx.createOscillator(); const g = ctx.createGain(); o.frequency.value = 880; g.gain.value = 0.2; o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.15); });
  } catch { /* 소리 없이 진동만 */ }
}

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
    <header class="top"><div><small>${p.source === 'ai' ? '✨ AI가 짠 프로그램' : '기본 프로그램'}</small><h2>${esc(p.name)}</h2></div></header>
    ${p.notes ? `<p class="notes">${esc(p.notes)}</p>` : ''}
    <div class="notice small">증량 규칙: 모든 세트에서 횟수 범위 <b>상한</b>을 목표 RPE 이하로 채우면 다음 운동에 증량 단위만큼 올려요. 여유가 크면(RPE 2 이상 낮음) 두 단계, 하한을 두 번 연속 못 채우면 10% 내려요.</div>
    ${p.days.map((d, di) => `
      <section class="card day" data-di="${di}">
        <div class="day-head"><h3>${di + 1}. ${esc(d.name)}</h3><button class="btn tiny" data-act="edit-day">이름·삭제</button></div>
        ${d.exercises.map((ex, xi) => `
          <button class="plan-row as-btn" data-act="edit-ex" data-xi="${xi}">
            <div><b>${esc(ex.name)}</b><small>${ex.sets}×${ex.repMin}–${ex.repMax} · RPE ${ex.rpe} · +${ex.inc}kg씩${ex.failStreak ? ' · 실패 1회' : ''}</small></div>
            <div class="w">${ex.weight == null ? '<span class="tag">무게 찾기</span>' : kg(ex.weight)}</div>
          </button>`).join('')}
        <button class="btn tiny" data-act="add-ex">+ 종목 추가</button>
      </section>`).join('')}
    <div class="btns col">
      <button class="btn" data-act="add-day">+ 운동일 추가</button>
      <button class="btn" data-act="regen-template">기본 프로그램으로 새로 만들기</button>
      <button class="btn" data-act="go-ai-program">✨ AI로 새로 짜기</button>
    </div>`;
}

function editExercise(di, xi) {
  const isNew = xi == null;
  const ex = isNew ? null : S.program.days[di].exercises[xi];
  const num = (name, label, v, step = 1) => `<label>${label}<input name="${name}" type="number" inputmode="decimal" step="${step}" value="${v ?? ''}"></label>`;
  const body = (e) => `
    <label>종목 이름<input name="name" value="${esc(e.name)}" required></label>
    <div class="row2"><label>종류<select name="type"><option value="compound" ${e.type === 'compound' ? 'selected' : ''}>다관절</option><option value="isolation" ${e.type === 'isolation' ? 'selected' : ''}>단관절</option></select></label>
    ${num('weight', '현재 무게(kg, 비우면 무게 찾기)', e.weight, 0.5)}</div>
    <div class="row3">${num('sets', '세트', e.sets)}${num('repMin', '최소 횟수', e.repMin)}${num('repMax', '최대 횟수', e.repMax)}</div>
    <div class="row3">${num('rpe', '목표 RPE', e.rpe, 0.5)}${num('inc', '증량(kg)', e.inc, 0.5)}${num('rest', '휴식(초)', e.rest, 15)}</div>
    <button type="button" class="btn link small" data-reset>목표에 맞는 기본값으로</button>`;

  const saveForm = (form, close, base) => {
    const f = new FormData(form);
    const n = (k, d) => (f.get(k) === '' ? d : Number(f.get(k)));
    const repMin = Math.max(1, n('repMin', 8));
    const out = {
      ...base, name: f.get('name').trim() || base.name, type: f.get('type'),
      weight: f.get('weight') === '' ? null : n('weight', null),
      sets: Math.max(1, n('sets', 3)), repMin, repMax: Math.max(repMin, n('repMax', repMin)),
      rpe: clamp(n('rpe', 8), 5, 10, 8), inc: Math.max(0.25, n('inc', 2.5)), rest: Math.max(0, n('rest', 90)),
    };
    const list = S.program.days[di].exercises;
    if (isNew) list.push(out); else list[xi] = out;
    persist(); close(); render();
  };

  if (isNew) {
    const groups = [['하체 다관절', (e) => e.body === 'lower' && e.type === 'compound'], ['하체 단관절', (e) => e.body === 'lower' && e.type === 'isolation'],
      ['상체 다관절', (e) => e.body === 'upper' && e.type === 'compound'], ['상체 단관절', (e) => e.body === 'upper' && e.type === 'isolation']];
    modal(`<h2>종목 추가</h2>
      ${groups.map(([g, fn]) => `<h4>${g}</h4><div class="chips wrap">${LIBRARY.filter(fn).map((e) => `<button class="chip" data-lib="${e.id}">${esc(e.name)}</button>`).join('')}</div>`).join('')}
      <h4>직접 입력</h4><div class="row-inline"><input id="custom-name" placeholder="종목 이름"><select id="custom-type"><option value="compound">다관절</option><option value="isolation">단관절</option></select><button class="btn" id="custom-add">추가</button></div>
      <div class="btns"><button class="btn" data-close>닫기</button></div>`, (m, close) => {
      m.addEventListener('click', (e) => {
        const id = e.target.dataset.lib; if (!id) return;
        S.program.days[di].exercises.push(makeExercise(id, S.profile)); persist(); close(); render(); toast('추가했어요');
      });
      m.querySelector('#custom-add').onclick = () => {
        const name = m.querySelector('#custom-name').value.trim(); if (!name) return;
        S.program.days[di].exercises.push(makeExercise({ name, type: m.querySelector('#custom-type').value, eq: 'machine', inc: 2.5 }, S.profile));
        persist(); close(); render();
      };
    });
    return;
  }

  modal(`<h2>종목 수정</h2><form id="ex-form">${body(ex)}
      <div class="btns"><button type="button" class="btn" data-move="-1">▲</button><button type="button" class="btn" data-move="1">▼</button>
      <button type="button" class="btn danger" data-del>삭제</button><span class="grow"></span><button type="button" class="btn" data-close>취소</button><button class="btn primary">저장</button></div></form>`,
  (m, close) => {
    const form = m.querySelector('#ex-form');
    form.onsubmit = (e) => { e.preventDefault(); saveForm(form, close, ex); };
    m.querySelector('[data-reset]').onclick = () => {
      const d = makeExercise({ name: ex.name, type: form.type.value, eq: ex.eq, inc: ex.inc }, S.profile);
      for (const k of ['sets', 'repMin', 'repMax', 'rpe', 'rest']) form[k].value = d[k];
    };
    m.querySelector('[data-del]').onclick = () => { if (confirm(`${ex.name}을(를) 뺄까요?`)) { S.program.days[di].exercises.splice(xi, 1); persist(); close(); render(); } };
    m.querySelectorAll('[data-move]').forEach((b) => b.onclick = () => {
      const list = S.program.days[di].exercises; const to = xi + Number(b.dataset.move);
      if (to < 0 || to >= list.length) return;
      [list[xi], list[to]] = [list[to], list[xi]]; persist(); close(); render();
    });
  });
}

/* ----- 기록 ----- */
function exerciseSeries() {
  const map = new Map();
  for (const s of [...S.sessions].reverse()) {
    if (s.deload) continue;
    for (const e of s.entries) {
      const done = e.sets.filter((x) => x.done && x.reps > 0);
      if (!done.length) continue;
      const best = done.reduce((b, x) => { const v = e1rm(Number(x.w), Number(x.reps), x.rpe); return v > b.v ? { v, x } : b; }, { v: 0, x: null });
      if (!map.has(e.exId)) map.set(e.exId, { name: e.name, pts: [] });
      map.get(e.exId).pts.push({ date: s.date, e1rm: best.v, top: `${best.x.w}kg × ${best.x.reps}${best.x.rpe ? ` @${best.x.rpe}` : ''}`, action: e.decision?.action });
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
  if (!S.sessions.length) return `<header class="top"><h2>기록</h2></header><p class="muted">아직 기록이 없어요. 첫 운동을 끝내면 여기에 쌓여요.</p>`;
  if (!S.histEx || !series.has(S.histEx)) S.histEx = series.keys().next().value;
  const cur = series.get(S.histEx);
  return `
    <header class="top"><h2>기록</h2></header>
    ${series.size ? `<section class="card">
      <select id="hist-ex">${[...series].map(([id, s]) => `<option value="${id}" ${id === S.histEx ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
      ${lineChart(cur.pts)}
      <table class="tbl"><thead><tr><th>날짜</th><th>최고 세트</th><th>추정 1RM</th><th>판단</th></tr></thead><tbody>
      ${[...cur.pts].reverse().slice(0, 8).map((p) => `<tr><td>${dateTxt(p.date)}</td><td>${esc(p.top)}</td><td>${p.e1rm}</td><td>${ACTION[p.action || 'skip'].icon} ${ACTION[p.action || 'skip'].label}</td></tr>`).join('')}
      </tbody></table></section>` : ''}
    <h3 class="sub">운동 일지</h3>
    ${S.sessions.slice(0, 40).map((s, i) => `
      <details class="card log"><summary><b>${dateTxt(s.date)}</b> ${esc(s.dayName)}${s.deload ? ' <span class="tag">디로드</span>' : ''}<span class="vol">${sessionVolume(s).toLocaleString()}kg</span></summary>
        ${s.feeling ? `<p class="muted small">컨디션: ${esc(s.feeling)}</p>` : ''}
        ${s.entries.map((e) => `<div class="log-ex"><b>${esc(e.name)}</b> <span>${e.sets.filter((x) => x.done).map((x) => `${x.w}×${x.reps}${x.rpe ? `@${x.rpe}` : ''}`).join(', ') || '건너뜀'}</span>
          ${e.decision ? `<small>${ACTION[e.decision.action].icon} ${ACTION[e.decision.action].label} → ${kg(e.decision.nextWeight)}</small>` : ''}</div>`).join('')}
        <button class="btn tiny danger" data-act="del-session" data-i="${i}">이 기록 삭제</button>
      </details>`).join('')}`;
}

/* ----- AI 코치 ----- */
function viewCoach() {
  if (!S.apiKey) return `<header class="top"><h2>✨ AI 코치</h2></header>
    <div class="card"><p>AI 코치는 Claude가 내 기록을 읽고 무게·세트·횟수 조정과 디로드 시점을 제안해 주는 기능이에요. 증량 엔진은 키 없이도 항상 동작합니다.</p>
    <p>쓰려면 <b>Anthropic API 키</b>가 필요해요. <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">Anthropic 콘솔</a>에서 키를 만든 뒤 설정 탭에 넣어 주세요.</p>
    <button class="btn primary" data-tab="settings">설정으로</button></div>`;
  const r = S.state.lastReview;
  const exName = (id) => { for (const d of S.program.days) for (const e of d.exercises) if (e.id === id) return e.name; return null; };
  const FIELD = { weight: '무게(kg)', sets: '세트', repMin: '최소 횟수', repMax: '최대 횟수', rpe: '목표 RPE', inc: '증량 단위(kg)', rest: '휴식(초)' };
  const draft = S.state.draftProgram;
  return `
    <header class="top"><h2>✨ AI 코치</h2></header>
    <section class="card">
      <h3>최근 기록 검토</h3>
      <p class="muted small">최근 16회 기록과 지금 프로그램을 보고 처방 조정, 디로드 여부를 알려 줘요.</p>
      <textarea id="q" rows="2" placeholder="궁금한 점(선택): 예) 벤치가 3주째 그대로예요 / 어깨가 살짝 불편해요"></textarea>
      <button class="btn primary" data-act="review" ${S.busy ? 'disabled' : ''}>${S.busy === 'review' ? '검토 중… (최대 1분)' : '검토받기'}</button>
      ${r ? `<div class="review">
        <p class="muted small">${dateTxt(r.at)} 검토</p>
        <p>${esc(r.summary)}</p>
        ${r.deloadRecommended ? `<div class="notice warn">AI가 다음 한 주 디로드를 권해요. <button class="btn small primary" data-act="start-deload">디로드 시작</button></div>` : ''}
        ${r.adjustments.length ? `<h4>제안된 변경</h4>${r.adjustments.map((a, i) => {
          const n = exName(a.exerciseId);
          return n ? `<label class="adj ${a.applied ? 'applied' : ''}"><input type="checkbox" data-adj="${i}" ${a.applied ? 'disabled checked' : 'checked'}>
            <span><b>${esc(n)}</b> ${FIELD[a.field] || a.field} → <b>${a.value}</b><small>${esc(a.reason)}</small></span></label>` : '';
        }).join('')}${r.adjustments.some((a) => !a.applied) ? '<button class="btn" data-act="apply-adj">선택한 변경 적용</button>' : ''}` : '<p class="muted small">지금 처방을 그대로 유지하면 된대요.</p>'}
        ${r.tips?.length ? `<h4>조언</h4><ul>${r.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      </div>` : ''}
    </section>
    <section class="card" id="ai-program">
      <h3>프로그램 새로 짜기</h3>
      <p class="muted small">목표·수준(설정 탭)과 요청을 반영해 새 프로그램을 짜요. 같은 종목은 지금 무게를 이어받아요.</p>
      <textarea id="req" rows="2" placeholder="예: 하체 위주로, 집 근처 헬스장엔 스미스머신만 있어요"></textarea>
      <button class="btn" data-act="gen" ${S.busy ? 'disabled' : ''}>${S.busy === 'gen' ? 'AI가 짜는 중… (최대 1~2분)' : 'AI로 짜기'}</button>
      ${draft ? `<div class="draft"><h4>${esc(draft.name)}</h4><p class="small">${esc(draft.notes)}</p>
        ${draft.days.map((d) => `<div class="draft-day"><b>${esc(d.name)}</b><ul>${d.exercises.map((e) => `<li>${esc(e.name)} — ${e.sets}×${e.repMin}–${e.repMax} @RPE${e.rpe}${e.weight != null ? ` · ${kg(e.weight)}` : ''}</li>`).join('')}</ul></div>`).join('')}
        <div class="btns"><button class="btn" data-act="drop-draft">버리기</button><button class="btn primary" data-act="use-draft">이 프로그램으로 바꾸기</button></div></div>` : ''}
    </section>
    <p class="muted small">AI 제안은 참고용이에요. 통증이 있으면 운동을 멈추고 전문가와 상담하세요.</p>`;
}

async function runReview(question) {
  if (!S.sessions.length) return toast('먼저 운동을 한 번 기록해 주세요');
  S.busy = 'review'; render();
  try {
    const out = await reviewTraining({ apiKey: S.apiKey, profile: S.profile, program: S.program, sessions: S.sessions, question });
    S.state.lastReview = { ...out, at: new Date().toISOString() }; persist();
  } catch (err) { toast(err.message); }
  S.busy = null; render();
}

async function runGenerate(request) {
  S.busy = 'gen'; render();
  try {
    const out = await generateProgram({ apiKey: S.apiKey, profile: S.profile, request });
    S.state.draftProgram = programFromAi(out, S.program); persist();
  } catch (err) { toast(err.message); }
  S.busy = null; render();
}

/* ----- 설정 ----- */
function viewSettings() {
  return `
    <header class="top"><h2>설정</h2></header>
    <form id="settings-form" class="card"><h3>목표와 나</h3>${profileForm(S.profile)}
      <p class="muted small">목표를 바꿔도 지금 프로그램은 그대로예요. 새 목표에 맞게 바꾸려면 프로그램 탭에서 새로 만드세요.</p>
      <button class="btn primary">저장</button></form>
    <section class="card"><h3>Anthropic API 키 (AI 코치용)</h3>
      <p class="muted small">키는 이 기기 브라우저에만 저장되고 Anthropic API로만 보내져요. 사용량만큼 요금이 나오니 <a href="https://console.anthropic.com/settings/limits" target="_blank" rel="noopener">콘솔</a>에서 월 사용 한도를 걸어 두세요. 이 기기를 다른 사람과 같이 쓰면 넣지 마세요.</p>
      <div class="row-inline"><input id="key" type="password" autocomplete="off" placeholder="${S.apiKey ? '저장됨 (바꾸려면 새 키 입력)' : 'sk-ant-...'}">
      <button class="btn" data-act="save-key">저장</button>${S.apiKey ? '<button class="btn danger" data-act="del-key">삭제</button>' : ''}</div></section>
    <section class="card"><h3>디로드</h3>
      <p class="muted small">${LEVELS[S.profile.level].label}는 약 ${LEVELS[S.profile.level].deloadEvery}주마다 권해요. 지금까지 ${S.state.sessionsSinceDeload || 0}회 운동.</p>
      ${S.state.deloadLeft ? `<button class="btn" data-act="end-deload">디로드 끝내기</button>` : `<button class="btn" data-act="start-deload">지금 디로드 시작 (${S.profile.days}회)</button>`}</section>
    <section class="card"><h3>백업</h3>
      <p class="muted small">기록은 이 기기에만 있어요. 폰을 바꾸기 전에 파일로 저장해 두세요.</p>
      <div class="btns"><button class="btn" data-act="export">백업 파일 저장</button><label class="btn">불러오기<input type="file" id="import" accept="application/json,.json" hidden></label></div>
      <button class="btn link danger" data-act="reset">모든 데이터 지우기</button></section>
    <p class="muted small center">운동 코치 · 오프라인에서도 기록과 증량 계산이 돼요</p>`;
}

/* ---------- 이벤트 ---------- */
function afterRender() {
  const sf = $('#settings-form');
  if (sf) sf.onsubmit = (e) => { e.preventDefault(); S.profile = readProfile(sf); persist(); toast('저장했어요'); render(); };
  const he = $('#hist-ex');
  if (he) he.onchange = () => { S.histEx = he.value; render(); };
  const imp = $('#import');
  if (imp) imp.onchange = async () => {
    const f = imp.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!d.app || d.app !== 'workout-coach') throw new Error();
      if (!confirm('지금 데이터를 백업 파일 내용으로 바꿀까요?')) return;
      Object.assign(S, { profile: d.profile, program: d.program, sessions: d.sessions || [], state: { ...S.state, ...d.state, current: null } });
      persist(); toast('불러왔어요'); render();
    } catch { toast('백업 파일이 아니에요'); }
  };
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
    case 'pick-day': S.state.nextDay = Number(t.dataset.i); persist(); render(); break;
    case 'start': startSession(); break;
    case 'toggle-set': {
      const ei = Number(exEl.dataset.ei), si = Number(t.closest('[data-si]').dataset.si);
      const entry = S.state.current.entries[ei]; const s = entry.sets[si];
      if (!s.done && String(s.w ?? '').trim() === '') return toast('무게를 적어 주세요');
      s.done = !s.done; persist(); render();
      if (s.done) startTimer(entry.plan.rest);
      break;
    }
    case 'add-set': {
      const entry = S.state.current.entries[Number(exEl.dataset.ei)]; const last = entry.sets.at(-1) || { w: '', reps: entry.plan.repMin };
      entry.sets.push({ w: last.w, reps: last.reps, rpe: '', done: false }); persist(); render(); break;
    }
    case 'rest': startTimer(Number(t.dataset.sec)); break;
    case 'finish': finishSession(); break;
    case 'cancel-session': if (confirm('이번 운동 기록을 버릴까요?')) { S.state.current = null; persist(); stopTimer(); keepAwake(false); render(); } break;
    case 'start-deload': S.state.deloadLeft = Number(S.profile.days) || 3; persist(); toast('디로드 주간 시작'); render(); break;
    case 'skip-deload': S.state.sessionsSinceDeload = Math.max(0, (S.state.sessionsSinceDeload || 0) - Number(S.profile.days)); persist(); render(); break;
    case 'end-deload': S.state.deloadLeft = 0; S.state.sessionsSinceDeload = 0; persist(); render(); break;
    case 'edit-ex': editExercise(Number(dayEl.dataset.di), Number(t.dataset.xi)); break;
    case 'add-ex': editExercise(Number(dayEl.dataset.di), null); break;
    case 'edit-day': {
      const di = Number(dayEl.dataset.di); const d = S.program.days[di];
      const name = prompt('운동일 이름 (비우면 이 운동일 삭제)', d.name);
      if (name === null) break;
      if (!name.trim()) { if (S.program.days.length > 1 && confirm(`${d.name}을(를) 삭제할까요?`)) { S.program.days.splice(di, 1); S.state.nextDay = 0; } }
      else d.name = name.trim();
      persist(); render(); break;
    }
    case 'add-day': S.program.days.push({ id: uid(), name: `운동일 ${S.program.days.length + 1}`, exercises: [] }); persist(); render(); break;
    case 'regen-template':
      if (confirm('기본 프로그램으로 새로 만들까요? 지금 프로그램의 무게 설정은 사라져요. (기록은 남아요)')) {
        S.program = templateProgram(S.profile); S.state.nextDay = 0; persist(); render();
      }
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
    case 'use-draft': S.program = S.state.draftProgram; S.state.draftProgram = null; S.state.nextDay = 0; persist(); S.tab = 'program'; render(); toast('새 프로그램으로 바꿨어요'); break;
    case 'del-session': if (confirm('이 기록을 삭제할까요? (이미 반영된 무게는 그대로예요)')) { S.sessions.splice(Number(t.dataset.i), 1); persist(); render(); } break;
    case 'save-key': { const k = $('#key').value.trim(); if (!k) return; setApiKey(k); toast('키를 저장했어요'); render(); break; }
    case 'del-key': setApiKey(''); toast('키를 지웠어요'); render(); break;
    case 'export': {
      const blob = new Blob([JSON.stringify({ app: 'workout-coach', v: 1, exportedAt: new Date().toISOString(), profile: S.profile, program: S.program, sessions: S.sessions, state: S.state }, null, 1)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `운동기록-${new Date().toISOString().slice(0, 10)}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000); break;
    }
    case 'reset':
      if (confirm('프로필, 프로그램, 모든 기록을 지울까요? 되돌릴 수 없어요.')) {
        for (const k of ['profile', 'program', 'sessions', 'state']) localStorage.removeItem(K + k);
        location.reload();
      }
      break;
  }
});

// 세트 입력: 값만 저장하고 다시 그리지 않음(키보드 유지). 1세트 무게를 바꾸면 아직 안 한 뒷세트도 따라감
app.addEventListener('change', (e) => {
  const f = e.target.dataset.f; if (!f || !S.state.current) return;
  const ei = Number(e.target.closest('[data-ei]').dataset.ei), si = Number(e.target.closest('[data-si]').dataset.si);
  const entry = S.state.current.entries[ei];
  entry.sets[si][f] = e.target.value;
  if (f === 'w') {
    entry.sets.forEach((s, i) => {
      if (i > si && !s.done) { s.w = e.target.value; const inp = document.querySelector(`[data-ei="${ei}"] [data-si="${i}"] [data-f="w"]`); if (inp) inp.value = e.target.value; }
    });
  }
  persist();
});
app.addEventListener('change', (e) => { if (e.target.id === 'feeling' && S.state.current) { S.state.current.feeling = e.target.value; persist(); } });

if (S.state.current) keepAwake(true);
render();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
