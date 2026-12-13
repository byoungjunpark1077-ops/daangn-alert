/* 하루 – 손글씨 플래너 (빌드 없는 순수 JS) */
'use strict';

/* ───────── 종이 규격 (논리 단위, 기기와 상관없이 같음) ───────── */
const PW = 1000, PH = 1414;
// 오늘 해야 할 일(왼쪽): 상태 칸 + 할 일 칸 / 내일 할 일(오른쪽): 같은 줄, 같은 폭
const ROW = { top: 250, h: 52, n: 13 };
const TD = { x0: 40, taskX: 100, x1: 500 };
const TM = { x0: 560, x1: 960 };
const SHIFT = TD.taskX - TM.x0; // 내일 할 일 → 다음날 오늘 해야 할 일로 옮길 때 가로 이동
const NOTE = { head: 978, top: 1000, lineH: 48, bottom: 1376 };
const ROW_END = ROW.top + ROW.n * ROW.h;
const FONT = '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
const C = { ink: '#2b3a55', muted: '#8a8172', line: '#ddd6c8', faint: '#ece6da', paper: '#fffdf7', sun: '#c0392b', sat: '#2c5aa0', good: '#2f7d4f' };
const MARK = { done: '#2f7d4f', fwd: '#2c5aa0', cancel: '#b03a2e', prog: '#2b3a55' };
const WIDTHS = [1.6, 2.4, 3.6];
const WD = ['일', '월', '화', '수', '목', '금', '토'];

/* ───────── 날짜 ───────── */
const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return fmt(d); };
const today = () => fmt(new Date());
const label = (s) => { const d = parse(s); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WD[d.getDay()]})`; };

/* ───────── 저장소 (IndexedDB) ───────── */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('haru-diary', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('days', { keyPath: 'date' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const done = (t) => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error); });
  return {
    async get(date) { return req((await open()).transaction('days').objectStore('days').get(date)); },
    async range(a, b) { return req((await open()).transaction('days').objectStore('days').getAll(IDBKeyRange.bound(a, b))); },
    async all() { return req((await open()).transaction('days').objectStore('days').getAll()); },
    async putMany(recs) {
      const t = (await open()).transaction('days', 'readwrite');
      const s = t.objectStore('days');
      recs.forEach((r) => s.put(r));
      return done(t);
    },
  };
})();
const newDay = (date) => ({ date, P: [], status: {}, updated: 0 });
const norm = (rec, date) => { rec = rec || newDay(date); rec.P = rec.P || []; rec.status = rec.status || {}; return rec; };

/* ───────── 상태 ───────── */
const ls = (k, v) => (v === undefined ? localStorage.getItem('haru.' + k) : localStorage.setItem('haru.' + k, v));
const st = {
  date: today(), day: newDay(today()), prev: newDay(addDays(today(), -1)), inh: [],
  tool: 'pen', color: ls('color') || '#1f1f1f', widthIdx: Number(ls('width') ?? 1),
  fit: ls('fit') || 'width',
  fingerDraw: ls('finger') === '1', penSeen: ls('penSeen') === '1', penDown: false,
  undo: [], redo: [], scale: 1, dirty: new Set(), loadToken: 0,
};

const $ = (q) => document.querySelector(q);
const stage = $('#stage');
const pageEl = $('.page');
const [bgCv, inkCv, liveCv] = pageEl.querySelectorAll('canvas');
const bgx = bgCv.getContext('2d'), inkx = inkCv.getContext('2d'), livex = liveCv.getContext('2d');

/* ───────── 획 ───────── */
const bboxes = new WeakMap();
function bbox(s) {
  let b = bboxes.get(s);
  if (b) return b;
  const p = s.p; b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] < b[0]) b[0] = p[i]; if (p[i + 1] < b[1]) b[1] = p[i + 1];
    if (p[i] > b[2]) b[2] = p[i]; if (p[i + 1] > b[3]) b[3] = p[i + 1];
  }
  bboxes.set(s, b);
  return b;
}
function rowIn(s, x0, x1) {
  const b = bbox(s), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  if (cx < x0 || cx > x1 || cy < ROW.top || cy >= ROW_END) return -1;
  return Math.floor((cy - ROW.top) / ROW.h);
}
const todayRow = (s) => rowIn(s, TD.taskX - 6, TD.x1 + 30);
const tmrRow = (s) => rowIn(s, TM.x0 - 30, TM.x1 + 20);

// 전날 '내일 할 일' 획을 오늘 '오늘 해야 할 일' 자리로 옮긴 사본
function inherited(prev) {
  return prev.P.filter((s) => tmrRow(s) >= 0).map((orig) => {
    const p = orig.p.slice();
    for (let i = 0; i < p.length; i += 3) p[i] = Math.round((p[i] + SHIFT) * 10) / 10;
    return { s: { ...orig, p }, orig };
  });
}

// 달성률: 완료 ÷ (적은 할 일 − 취소)
function progress(day, inh) {
  const rows = new Set();
  for (const s of day.P) { const r = todayRow(s); if (r >= 0) rows.add(r); }
  for (const { s } of inh) { const r = todayRow(s); if (r >= 0) rows.add(r); }
  for (const [r, v] of Object.entries(day.status)) if (v) rows.add(Number(r));
  let done = 0, cancel = 0;
  rows.forEach((r) => { if (day.status[r] === 'done') done++; else if (day.status[r] === 'cancel') cancel++; });
  const total = rows.size - cancel;
  return { total, done, pct: total > 0 ? Math.round((done / total) * 100) : null };
}

const strokeWidth = (s, pr) => (s.f ? s.w : s.w * (0.45 + pr * 1.1));
function drawStroke(c, s) {
  const p = s.p, n = p.length / 3;
  c.save();
  c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = s.c; c.fillStyle = s.c;
  if (s.t === 'hl') {
    c.globalAlpha = 0.4; c.lineWidth = s.w;
    c.beginPath(); c.moveTo(p[0], p[1]);
    if (n === 1) c.lineTo(p[0] + 0.1, p[1]);
    for (let i = 1; i < n - 1; i++) c.quadraticCurveTo(p[i * 3], p[i * 3 + 1], (p[i * 3] + p[i * 3 + 3]) / 2, (p[i * 3 + 1] + p[i * 3 + 4]) / 2);
    if (n > 1) c.lineTo(p[(n - 1) * 3], p[(n - 1) * 3 + 1]);
    c.stroke(); c.restore(); return;
  }
  if (n === 1) {
    c.beginPath(); c.arc(p[0], p[1], strokeWidth(s, p[2]) / 2, 0, Math.PI * 2); c.fill(); c.restore(); return;
  }
  let px = p[0], py = p[1];
  for (let i = 1; i < n; i++) {
    const x = p[i * 3], y = p[i * 3 + 1];
    const ex = i < n - 1 ? (x + p[i * 3 + 3]) / 2 : x;
    const ey = i < n - 1 ? (y + p[i * 3 + 4]) / 2 : y;
    c.lineWidth = strokeWidth(s, (p[i * 3 + 2] + p[i * 3 - 1]) / 2);
    c.beginPath(); c.moveTo(px, py); c.quadraticCurveTo(x, y, ex, ey); c.stroke();
    px = ex; py = ey;
  }
  c.restore();
}
function drawInk(c, strokes) {
  for (const s of strokes) if (s.t === 'hl') drawStroke(c, s);
  for (const s of strokes) if (s.t !== 'hl') drawStroke(c, s);
}
const allStrokes = () => st.inh.map((x) => x.s).concat(st.day.P);

/* ───────── 속지 ───────── */
function hline(c, x0, x1, y, color, w, dash) {
  c.save(); c.strokeStyle = color; c.lineWidth = w; if (dash) c.setLineDash(dash);
  c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke(); c.restore();
}
function vline(c, x, y0, y1, color, w) {
  c.save(); c.strokeStyle = color; c.lineWidth = w;
  c.beginPath(); c.moveTo(x, y0); c.lineTo(x, y1); c.stroke(); c.restore();
}
function text(c, s, x, y, font, color, align = 'left') {
  c.font = `${font} ${FONT}`; c.fillStyle = color; c.textAlign = align; c.textBaseline = 'alphabetic';
  c.fillText(s, x, y); c.textAlign = 'left';
}
function bar(c, x, y, w, h, color) {
  const r = h / 2;
  c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  c.lineTo(x + r, y + h); c.arc(x + r, y + r, r, Math.PI / 2, Math.PI * 1.5); c.fillStyle = color; c.fill();
}
function drawMark(c, kind, cx, cy) {
  c.save(); c.strokeStyle = c.fillStyle = MARK[kind]; c.lineWidth = 4; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath();
  if (kind === 'done') { c.moveTo(cx - 12, cy + 1); c.lineTo(cx - 3, cy + 10); c.lineTo(cx + 13, cy - 11); c.stroke(); }
  else if (kind === 'fwd') { c.moveTo(cx - 13, cy); c.lineTo(cx + 11, cy); c.moveTo(cx + 2, cy - 9); c.lineTo(cx + 12, cy); c.lineTo(cx + 2, cy + 9); c.stroke(); }
  else if (kind === 'cancel') { c.moveTo(cx - 10, cy - 10); c.lineTo(cx + 10, cy + 10); c.moveTo(cx + 10, cy - 10); c.lineTo(cx - 10, cy + 10); c.stroke(); }
  else if (kind === 'prog') { c.arc(cx, cy, 6.5, 0, Math.PI * 2); c.fill(); }
  c.restore();
}

function drawTemplate(c, date, day, inh) {
  c.fillStyle = C.paper; c.fillRect(0, 0, PW, PH);
  const d = parse(date), wd = d.getDay();
  const wdColor = wd === 0 ? C.sun : wd === 6 ? C.sat : C.ink;

  // 머리: 날짜
  const num = String(d.getDate());
  text(c, num, 46, 148, '700 108px', wdColor);
  c.font = `700 108px ${FONT}`;
  const nx = 46 + c.measureText(num).width + 24;
  text(c, `${WD[wd]}요일`, nx, 98, '600 34px', wdColor);
  text(c, `${d.getFullYear()}년 ${d.getMonth() + 1}월`, nx, 138, '400 24px', C.muted);

  // 머리: 달성률
  const pr = progress(day, inh);
  text(c, '오늘 달성률', 960, 72, '500 20px', C.muted, 'right');
  if (pr.pct === null) {
    text(c, '–', 960, 132, '700 50px', C.line, 'right');
  } else {
    const col = pr.pct >= 100 ? C.good : C.ink;
    text(c, `${pr.pct}%`, 960, 134, '700 56px', col, 'right');
    c.font = `700 56px ${FONT}`;
    const pw = c.measureText(`${pr.pct}%`).width;
    text(c, `완료 ${pr.done} / ${pr.total}`, 960 - pw - 16, 132, '500 22px', C.muted, 'right');
  }
  const bx0 = 690, bw = 270, by = 150;
  bar(c, bx0, by, bw, 10, C.faint);
  if (pr.pct) bar(c, bx0, by, Math.max(10, bw * pr.pct / 100), 10, pr.pct >= 100 ? C.good : C.ink);
  hline(c, 40, 960, 176, C.ink, 2.5);

  // 오늘 해야 할 일
  text(c, '오늘 해야 할 일', 40, 222, '700 26px', C.ink);
  text(c, '상태', 70, 242, '500 16px', C.muted, 'center');
  hline(c, TD.x0, TD.x1, ROW.top, C.ink, 1.5);
  for (let i = 1; i <= ROW.n; i++) hline(c, TD.x0, TD.x1, ROW.top + i * ROW.h, C.line, 1.2);
  vline(c, TD.taskX, ROW.top - 26, ROW_END, C.line, 1.2);
  for (const [r, s] of Object.entries(day.status)) {
    if (!s) continue;
    const cy = ROW.top + r * ROW.h + ROW.h / 2;
    drawMark(c, s, 70, cy);
    if (s === 'cancel') hline(c, TD.taskX + 6, TD.x1 - 6, cy, 'rgba(176,58,46,.55)', 2);
  }

  // 내일 할 일
  text(c, '내일 할 일', TM.x0, 222, '700 26px', C.ink);
  text(c, '내일 쪽 ‘오늘 해야 할 일’로 넘어가요', TM.x1, 242, '400 15px', C.muted, 'right');
  hline(c, TM.x0, TM.x1, ROW.top, C.ink, 1.5);
  for (let i = 1; i <= ROW.n; i++) hline(c, TM.x0, TM.x1, ROW.top + i * ROW.h, C.line, 1.2);

  // 오늘의 기록
  text(c, '오늘의 기록', 40, NOTE.head, '700 26px', C.ink);
  hline(c, 40, 960, NOTE.top, C.ink, 1.5);
  for (let y = NOTE.top + NOTE.lineH; y <= NOTE.bottom; y += NOTE.lineH) hline(c, 40, 960, y, C.line, 1.2);
}

/* ───────── 화면 배치 ───────── */
function layout() {
  const W = stage.clientWidth, H = stage.clientHeight, padding = 28;
  const fitW = (W - padding) / PW;
  st.scale = st.fit === 'page' ? Math.min(fitW, (H - padding) / PH) : Math.min(fitW, 1.6);
  stage.classList.toggle('fitw', st.fit !== 'page');
  pageEl.style.width = `${Math.round(PW * st.scale)}px`;
  pageEl.style.height = `${Math.round(PH * st.scale)}px`;
  let k = st.scale * (window.devicePixelRatio || 1);
  const cap = 7e6;
  if (PW * PH * k * k > cap) k = Math.sqrt(cap / (PW * PH));
  for (const cv of [bgCv, inkCv, liveCv]) {
    cv.width = Math.round(PW * k); cv.height = Math.round(PH * k);
    cv.getContext('2d').setTransform(k, 0, 0, k, 0, 0);
  }
  renderAll();
}
function renderBg() { drawTemplate(bgx, st.date, st.day, st.inh); }
function renderInk() { inkx.clearRect(0, 0, PW, PH); drawInk(inkx, allStrokes()); }
function renderAll() { renderBg(); renderInk(); updateBar(); }

function updateBar() {
  const isToday = st.date === today();
  $('#dateBtn').innerHTML = `${label(st.date)}${isToday ? '<span class="today">오늘</span>' : ''}`;
  $('#todayBtn').disabled = isToday;
  document.querySelectorAll('.sw').forEach((b) => b.classList.toggle('on', st.tool === 'pen' && b.dataset.color === st.color));
  $('#hlBtn').classList.toggle('on', st.tool === 'hl');
  $('#eraserBtn').classList.toggle('on', st.tool === 'eraser');
  $('#widthBtn').querySelector('.w-ico').style.setProperty('--w', `${[2, 4, 7][st.widthIdx]}px`);
  $('#undoBtn').disabled = !st.undo.length;
  $('#redoBtn').disabled = !st.redo.length;
}

/* ───────── 날짜 이동·저장 ───────── */
let saveTimer = 0;
function markDirty(rec) {
  rec.updated = Date.now(); st.dirty.add(rec);
  clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 400);
}
async function flushSave() {
  clearTimeout(saveTimer);
  if (!st.dirty.size) return;
  const recs = [...st.dirty]; st.dirty.clear();
  try { await DB.putMany(recs); } catch (e) { recs.forEach((r) => st.dirty.add(r)); toast('저장하지 못했어요. 저장 공간을 확인해 주세요.'); console.error(e); }
}
async function goTo(date) {
  await flushSave();
  const token = ++st.loadToken;
  const prevDate = addDays(date, -1);
  const [rec, prev] = await Promise.all([DB.get(date), DB.get(prevDate)]);
  if (token !== st.loadToken) return;
  st.date = date; st.day = norm(rec, date); st.prev = norm(prev, prevDate);
  st.inh = inherited(st.prev);
  st.undo = []; st.redo = [];
  hideStatusMenu();
  renderAll();
  stage.scrollTop = 0;
}

/* ───────── 되돌리기 ───────── */
function pushUndo(a) { st.undo.push(a); if (st.undo.length > 200) st.undo.shift(); st.redo = []; updateBar(); }
function apply(a, reverse) {
  for (const src of ['day', 'prev']) {
    const list = a[src]; if (!list || !list.length) continue;
    const rec = st[src];
    if ((a.op === 'add') !== reverse) rec.P.push(...list);
    else { const ids = new Set(list.map((s) => s.id)); rec.P = rec.P.filter((s) => !ids.has(s.id)); }
    markDirty(rec);
  }
  if (a.prev && a.prev.length) st.inh = inherited(st.prev);
  renderBg(); renderInk();
}
function undo() { const a = st.undo.pop(); if (a) { apply(a, true); st.redo.push(a); } updateBar(); }
function redo() { const a = st.redo.pop(); if (a) { apply(a, false); st.undo.push(a); } updateBar(); }

/* ───────── 펜 입력 ───────── */
let active = null, liveRaf = 0, hintShown = false;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const r1 = (v) => Math.round(v * 10) / 10;

function toPage(e) {
  const r = pageEl.getBoundingClientRect();
  return { x: (e.clientX - r.left) / st.scale, y: (e.clientY - r.top) / st.scale };
}
function statusRowAt(x, y) {
  if (x < TD.x0 - 8 || x > TD.taskX || y < ROW.top || y >= ROW_END) return -1;
  return Math.floor((y - ROW.top) / ROW.h);
}
function drawLive() {
  liveRaf = 0;
  if (!active || active.kind !== 'draw') return;
  livex.clearRect(0, 0, PW, PH); drawStroke(livex, active.stroke);
}
function hits(s, x, y, R) {
  const b = bbox(s), m = R + s.w;
  if (x < b[0] - m || x > b[2] + m || y < b[1] - m || y > b[3] + m) return false;
  const p = s.p, rr = (R + s.w / 2) ** 2;
  for (let i = 0; i < p.length; i += 3) {
    if ((p[i] - x) ** 2 + (p[i + 1] - y) ** 2 < rr) return true;
    if (i + 3 < p.length) {
      const mx = (p[i] + p[i + 3]) / 2, my = (p[i + 1] + p[i + 4]) / 2;
      if ((mx - x) ** 2 + (my - y) ** 2 < rr) return true;
    }
  }
  return false;
}
function eraseAt(x, y) {
  const R = 12;
  let changed = false;
  const keep = [];
  for (const s of st.day.P) { if (hits(s, x, y, R)) { active.removed.day.push(s); changed = true; } else keep.push(s); }
  st.day.P = keep;
  // 전날에서 넘어온 글씨를 지우면 전날 '내일 할 일'에서도 지워짐
  const gone = st.inh.filter((it) => hits(it.s, x, y, R));
  if (gone.length) {
    const ids = new Set(gone.map((it) => it.orig.id));
    active.removed.prev.push(...gone.map((it) => it.orig));
    st.prev.P = st.prev.P.filter((s) => !ids.has(s.id));
    st.inh = st.inh.filter((it) => !ids.has(it.orig.id));
    changed = true;
  }
  if (changed) renderInk();
}
function eraseAlong(pt) {
  const last = active.last || pt;
  const n = Math.max(1, Math.ceil(Math.hypot(pt.x - last.x, pt.y - last.y) / 6));
  for (let i = 1; i <= n; i++) eraseAt(last.x + (pt.x - last.x) * i / n, last.y + (pt.y - last.y) * i / n);
  active.last = pt;
}

function onDown(e) {
  const type = e.pointerType;
  if (type === 'pen' && !st.penSeen) { st.penSeen = true; ls('penSeen', '1'); }
  const drawer = type === 'pen' || type === 'mouse' || (type === 'touch' && st.fingerDraw && !st.penDown);
  if (active) {
    if (active.kind === 'touch' && type !== 'touch') active = null; // 손가락 제스처 중 펜이 닿으면 펜 우선
    else return;
  }
  if (type === 'touch' && st.penDown) return; // 손바닥 무시
  e.preventDefault();
  hideStatusMenu();
  const pt = toPage(e);
  if (drawer) {
    try { pageEl.setPointerCapture(e.pointerId); } catch (_) { /* 무시 */ }
    if (type === 'pen') st.penDown = true;
    if (st.tool === 'eraser' || (type === 'pen' && (e.buttons & 34))) {
      active = { kind: 'erase', id: e.pointerId, removed: { day: [], prev: [] }, last: null };
      eraseAlong(pt);
      return;
    }
    const hl = st.tool === 'hl';
    const s = {
      id: uid(), t: hl ? 'hl' : 'pen', c: hl ? '#ffd84d' : st.color,
      w: hl ? 22 : WIDTHS[st.widthIdx], p: [r1(pt.x), r1(pt.y), type === 'pen' ? Math.round((e.pressure || 0.5) * 100) / 100 : 0.5],
    };
    if (type !== 'pen') s.f = 1;
    active = { kind: 'draw', id: e.pointerId, stroke: s, t0: Date.now(), x0: pt.x, y0: pt.y, far: false };
    if (!liveRaf) liveRaf = requestAnimationFrame(drawLive);
  } else {
    active = { kind: 'touch', id: e.pointerId, sx: e.clientX, sy: e.clientY, top0: stage.scrollTop, t0: Date.now(), moved: false };
  }
}

function onMove(e) {
  if (!active || e.pointerId !== active.id) return;
  e.preventDefault();
  if (active.kind === 'touch') {
    const dx = e.clientX - active.sx, dy = e.clientY - active.sy;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) active.moved = true;
    if (Math.abs(dy) > Math.abs(dx)) stage.scrollTop = active.top0 - dy;
    return;
  }
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of (evs.length ? evs : [e])) {
    const pt = toPage(ev);
    if (active.kind === 'erase') { eraseAlong(pt); continue; }
    const p = active.stroke.p, n = p.length;
    if (Math.hypot(pt.x - p[n - 3], pt.y - p[n - 2]) < 0.6) continue;
    if (Math.hypot(pt.x - active.x0, pt.y - active.y0) > 7) active.far = true;
    p.push(r1(pt.x), r1(pt.y), ev.pointerType === 'pen' ? Math.round((ev.pressure || 0.5) * 100) / 100 : 0.5);
  }
  if (active.kind === 'draw' && !liveRaf) liveRaf = requestAnimationFrame(drawLive);
}

function onUp(e) {
  if (!active || e.pointerId !== active.id) return;
  const a = active; active = null;
  if (e.pointerType === 'pen') st.penDown = false;
  if (a.kind === 'touch') {
    if (e.type === 'pointercancel') return;
    const dx = e.clientX - a.sx, dy = e.clientY - a.sy;
    if (!a.moved && Date.now() - a.t0 < 600) {
      const pt = toPage(e), row = statusRowAt(pt.x, pt.y);
      if (row >= 0) showStatusMenu(row);
    } else if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      goTo(addDays(st.date, dx < 0 ? 1 : -1));
    } else if (a.moved && !st.penSeen && !st.fingerDraw && !hintShown && stage.scrollTop === a.top0) {
      hintShown = true; toast('펜 없이 쓰려면 ⋯ 메뉴에서 ‘손가락으로도 쓰기’를 켜세요.');
    }
    return;
  }
  if (a.kind === 'erase') {
    const { day, prev } = a.removed;
    if (day.length || prev.length) {
      if (day.length) markDirty(st.day);
      if (prev.length) markDirty(st.prev);
      pushUndo({ op: 'del', day, prev });
      renderBg();
    }
    return;
  }
  if (liveRaf) { cancelAnimationFrame(liveRaf); liveRaf = 0; }
  livex.clearRect(0, 0, PW, PH);
  const row = statusRowAt(a.x0, a.y0);
  if (!a.far && row >= 0 && Date.now() - a.t0 < 600) { showStatusMenu(row); return; }
  st.day.P.push(a.stroke);
  if (a.stroke.t === 'hl') renderInk(); else drawStroke(inkx, a.stroke);
  pushUndo({ op: 'add', day: [a.stroke] });
  markDirty(st.day);
  if (todayRow(a.stroke) >= 0) renderBg(); // 달성률 다시 계산
}

pageEl.addEventListener('pointerdown', onDown);
pageEl.addEventListener('pointermove', onMove);
pageEl.addEventListener('pointerup', onUp);
pageEl.addEventListener('pointercancel', onUp);
// iOS 사파리의 스크롤·확대·돋보기 막기
for (const ev of ['touchstart', 'touchmove']) stage.addEventListener(ev, (e) => { if (e.target.closest('.page')) e.preventDefault(); }, { passive: false });
stage.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());

/* ───────── 상태 표시 (✓ → ✗ •) ───────── */
let menuRow = -1;
function showStatusMenu(row) {
  menuRow = row;
  const m = $('#statusMenu');
  const cur = st.day.status[row];
  m.querySelectorAll('button').forEach((b) => b.classList.toggle('cur', b.dataset.s === cur));
  m.hidden = false;
  const r = pageEl.getBoundingClientRect();
  const x = r.left + TD.taskX * st.scale + 8, y = r.top + (ROW.top + row * ROW.h) * st.scale;
  m.style.left = `${Math.min(x, innerWidth - m.offsetWidth - 8)}px`;
  m.style.top = `${Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8))}px`;
}
function hideStatusMenu() { $('#statusMenu').hidden = true; menuRow = -1; }
$('#statusMenu').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || menuRow < 0) return;
  const s = b.dataset.s;
  if (s === 'none') delete st.day.status[menuRow]; else st.day.status[menuRow] = s;
  hideStatusMenu();
  renderBg(); markDirty(st.day);
  if (s === 'done' && progress(st.day, st.inh).pct === 100) toast('오늘 할 일을 모두 끝냈어요! 100%');
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#statusMenu, .page')) hideStatusMenu(); });

/* ───────── 달력 ───────── */
let monthCursor = null;
async function openMonth() {
  const d = parse(st.date); monthCursor = new Date(d.getFullYear(), d.getMonth(), 1);
  await renderMonth(); openPanel('monthPanel');
}
async function renderMonth() {
  const y = monthCursor.getFullYear(), m = monthCursor.getMonth();
  $('#mTitle').textContent = `${y}년 ${m + 1}월`;
  const first = fmt(new Date(y, m, 1)), last = fmt(new Date(y, m + 1, 0));
  await flushSave();
  const recs = new Map((await DB.range(addDays(first, -1), last)).map((r) => [r.date, norm(r, r.date)]));
  const g = $('#mGrid'); g.innerHTML = '';
  WD.forEach((w, i) => { const el = document.createElement('div'); el.className = `wd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}`; el.textContent = w; g.append(el); });
  const lead = new Date(y, m, 1).getDay(), days = new Date(y, m + 1, 0).getDate();
  for (let i = 0; i < lead; i++) { const el = document.createElement('div'); el.className = 'day blank'; g.append(el); }
  const t = today();
  for (let i = 1; i <= days; i++) {
    const ds = fmt(new Date(y, m, i)), wd = (lead + i - 1) % 7;
    const rec = recs.get(ds) || newDay(ds), prev = recs.get(addDays(ds, -1)) || newDay(addDays(ds, -1));
    const pr = progress(rec, inherited(prev));
    const el = document.createElement('button');
    el.className = `day${wd === 0 ? ' sun' : wd === 6 ? ' sat' : ''}${ds === t ? ' today' : ''}${ds === st.date ? ' sel' : ''}`;
    let info = '';
    if (pr.pct !== null) info = `<span class="pct">${pr.pct}%</span><span class="s">✓ ${pr.done}/${pr.total}</span>`;
    else if (rec.P.length) info = '<span class="dot"></span>';
    el.innerHTML = `<span class="n">${i}</span>${info}`;
    el.onclick = () => { closePanels(); goTo(ds); };
    g.append(el);
  }
}
$('#mPrev').onclick = () => { monthCursor.setMonth(monthCursor.getMonth() - 1); renderMonth(); };
$('#mNext').onclick = () => { monthCursor.setMonth(monthCursor.getMonth() + 1); renderMonth(); };
$('#mToday').onclick = () => { closePanels(); goTo(today()); };

/* ───────── 패널 ───────── */
function openPanel(id) {
  hideStatusMenu();
  document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== id; });
  $('#sheet').hidden = false;
}
function closePanels() { $('#sheet').hidden = true; }
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet' || e.target.closest('.close')) closePanels(); });

function openMenu() {
  $('#fingerChk').checked = st.fingerDraw;
  $('#viewSel').value = st.fit;
  const lb = Number(ls('lastBackup') || 0);
  const days = lb ? Math.floor((Date.now() - lb) / 864e5) : -1;
  $('#backupInfo').textContent = lb ? `마지막 백업: ${days === 0 ? '오늘' : `${days}일 전`}` : '아직 백업한 적이 없어요.';
  openPanel('menuPanel');
}
$('#fingerChk').onchange = (e) => { st.fingerDraw = e.target.checked; ls('finger', st.fingerDraw ? '1' : '0'); };
$('#viewSel').onchange = (e) => { st.fit = e.target.value; ls('fit', st.fit); layout(); };
$('#helpBtn').onclick = () => openPanel('helpPanel');

/* ───────── 내보내기·불러오기 ───────── */
async function shareOrDownload(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && 'ontouchend' in document) {
    try { await navigator.share({ files: [file], title: name }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return true;
}
$('#exportBtn').onclick = async () => {
  await flushSave();
  const days = (await DB.all()).map((d) => norm(d, d.date)).filter((d) => d.P.length || Object.keys(d.status).length);
  const blob = new Blob([JSON.stringify({ app: 'haru-diary', version: 2, exported: new Date().toISOString(), days })], { type: 'application/json' });
  if (await shareOrDownload(blob, `haru-backup-${today()}.json`)) { ls('lastBackup', String(Date.now())); toast(`${days.length}일 치 기록을 내보냈어요.`); closePanels(); }
};
$('#importBtn').onclick = () => $('#importFile').click();
$('#importFile').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'haru-diary' || !Array.isArray(data.days)) throw new Error('형식');
    await flushSave();
    const out = [];
    for (const raw of data.days) {
      if (!/^\d{4}-\d\d-\d\d$/.test(raw.date)) continue;
      const imp = norm(raw, raw.date);
      const cur = await DB.get(imp.date);
      if (!cur) { out.push(imp); continue; }
      const c = norm(cur, cur.date);
      const ids = new Set(c.P.map((s) => s.id));
      out.push({ ...c, P: c.P.concat(imp.P.filter((s) => !ids.has(s.id))), status: { ...c.status, ...imp.status }, updated: Math.max(c.updated || 0, imp.updated || 0) });
    }
    await DB.putMany(out);
    closePanels();
    await goTo(st.date);
    toast(`${out.length}일 치 기록을 불러왔어요.`);
  } catch (err) {
    console.error(err); toast('이 앱에서 내보낸 백업 파일이 아니에요.');
  }
};
$('#imgBtn').onclick = async () => {
  await flushSave();
  const c = document.createElement('canvas'); c.width = PW; c.height = PH;
  const x = c.getContext('2d');
  drawTemplate(x, st.date, st.day, st.inh); drawInk(x, allStrokes());
  const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
  if (await shareOrDownload(blob, `haru-${st.date}.png`)) closePanels();
};

/* ───────── 도구 막대 ───────── */
document.querySelectorAll('.sw').forEach((b) => b.onclick = () => { st.tool = 'pen'; st.color = b.dataset.color; ls('color', st.color); updateBar(); });
$('#hlBtn').onclick = () => { st.tool = st.tool === 'hl' ? 'pen' : 'hl'; updateBar(); };
$('#eraserBtn').onclick = () => { st.tool = st.tool === 'eraser' ? 'pen' : 'eraser'; updateBar(); };
$('#widthBtn').onclick = () => { st.widthIdx = (st.widthIdx + 1) % WIDTHS.length; ls('width', String(st.widthIdx)); if (st.tool === 'eraser') st.tool = 'pen'; updateBar(); };
$('#undoBtn').onclick = undo;
$('#redoBtn').onclick = redo;
$('#prevDay').onclick = () => goTo(addDays(st.date, -1));
$('#nextDay').onclick = () => goTo(addDays(st.date, 1));
$('#todayBtn').onclick = () => goTo(today());
$('#dateBtn').onclick = openMonth;
$('#menuBtn').onclick = openMenu;

document.addEventListener('keydown', (e) => {
  if (!$('#sheet').hidden) { if (e.key === 'Escape') closePanels(); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (e.key === 'ArrowRight') goTo(addDays(st.date, 1));
  else if (e.key === 'ArrowLeft') goTo(addDays(st.date, -1));
});

let resizeTimer = 0;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layout, 120); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSave();
  else if (st.lastToday && st.lastToday !== today() && st.date === st.lastToday) goTo(today()); // 자정 넘겨 다시 열면 오늘로
  st.lastToday = today();
});
window.addEventListener('pagehide', flushSave);

let toastTimer = 0;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
}

/* ───────── 시작 ───────── */
(async () => {
  st.lastToday = today();
  layout();
  await goTo(today());
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!ls('seenHelp2')) { ls('seenHelp2', '1'); openPanel('helpPanel'); }
})();
