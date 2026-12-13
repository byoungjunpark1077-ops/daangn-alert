/* 하루 – 손글씨 플래너 (빌드 없는 순수 JS) */
'use strict';

/* ───────── 종이 규격 (논리 단위, 기기와 상관없이 같음) ───────── */
const PW = 1000, PH = 1414;
const T = { x0: 40, prioX: 100, taskX: 170, x1: 590, head: 215, top: 250, rowH: 56, rows: 20 };
const SC = { x0: 620, labelX: 680, x1: 960, top: 250, slotH: 37, from: 7, to: 22 };
const RP = { top: 220, lineH: 50, bottom: 1370 };
const FONT = '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
const C = { ink: '#2b3a55', muted: '#8a8172', line: '#ddd6c8', faint: '#ece6da', paper: '#fffdf7', sun: '#c0392b', sat: '#2c5aa0' };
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
const newDay = (date) => ({ date, L: [], R: [], status: {}, fwd: {}, from: {}, updated: 0 });

/* ───────── 상태 ───────── */
const ls = (k, v) => (v === undefined ? localStorage.getItem('haru.' + k) : localStorage.setItem('haru.' + k, v));
const st = {
  date: today(), day: newDay(today()),
  tool: 'pen', color: ls('color') || '#1f1f1f', widthIdx: Number(ls('width') ?? 1),
  view: ls('view') || 'auto', side: 'L', spread: true,
  fingerDraw: ls('finger') === '1', penSeen: ls('penSeen') === '1', penDown: false,
  undo: [], redo: [], scale: 1, dirty: false, loadToken: 0,
};

const $ = (q) => document.querySelector(q);
const stage = $('#stage');
const pages = {};
document.querySelectorAll('.page').forEach((el) => {
  const [bg, ink, live] = el.querySelectorAll('canvas');
  pages[el.dataset.side] = { el, bg, ink, live, bgx: bg.getContext('2d'), inkx: ink.getContext('2d'), livex: live.getContext('2d'), k: 1 };
});

/* ───────── 획 그리기 ───────── */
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
function drawMark(c, kind, cx, cy) {
  c.save(); c.strokeStyle = c.fillStyle = MARK[kind]; c.lineWidth = 4; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath();
  if (kind === 'done') { c.moveTo(cx - 12, cy + 1); c.lineTo(cx - 3, cy + 10); c.lineTo(cx + 13, cy - 11); c.stroke(); }
  else if (kind === 'fwd') { c.moveTo(cx - 13, cy); c.lineTo(cx + 11, cy); c.moveTo(cx + 2, cy - 9); c.lineTo(cx + 12, cy); c.lineTo(cx + 2, cy + 9); c.stroke(); }
  else if (kind === 'cancel') { c.moveTo(cx - 10, cy - 10); c.lineTo(cx + 10, cy + 10); c.moveTo(cx + 10, cy - 10); c.lineTo(cx - 10, cy + 10); c.stroke(); }
  else if (kind === 'prog') { c.arc(cx, cy, 6.5, 0, Math.PI * 2); c.fill(); }
  c.restore();
}

function drawTemplate(c, side, date, day) {
  c.fillStyle = C.paper; c.fillRect(0, 0, PW, PH);
  const d = parse(date), wd = d.getDay();
  const wdColor = wd === 0 ? C.sun : wd === 6 ? C.sat : C.ink;

  if (side === 'L') {
    const num = String(d.getDate());
    text(c, num, 46, 148, '700 108px', wdColor);
    c.font = `700 108px ${FONT}`;
    const nx = 46 + c.measureText(num).width + 24;
    text(c, `${WD[wd]}요일`, nx, 98, '600 34px', wdColor);
    text(c, `${d.getFullYear()}년 ${d.getMonth() + 1}월`, nx, 138, '400 24px', C.muted);
    const y0 = new Date(d.getFullYear(), 0, 1), y1 = new Date(d.getFullYear() + 1, 0, 1);
    const doy = Math.round((d - y0) / 864e5) + 1, total = Math.round((y1 - y0) / 864e5);
    text(c, `${doy}일째 · ${total - doy}일 남음`, 960, 138, '400 22px', C.muted, 'right');
    hline(c, 40, 960, 172, C.ink, 2.5);

    // 우선업무 목록
    text(c, '우선업무 목록', 40, 205, '700 24px', C.ink);
    text(c, '상태', 70, 240, '500 17px', C.muted, 'center');
    text(c, '순위', 135, 240, '500 17px', C.muted, 'center');
    text(c, '할 일', 182, 240, '500 17px', C.muted);
    hline(c, 40, 590, T.top, C.ink, 1.5);
    const tEnd = T.top + T.rows * T.rowH;
    for (let i = 1; i <= T.rows; i++) hline(c, 40, 590, T.top + i * T.rowH, C.line, 1.2);
    vline(c, T.prioX, T.head + 6, tEnd, C.line, 1.2);
    vline(c, T.taskX, T.head + 6, tEnd, C.line, 1.2);
    for (const [r, from] of Object.entries(day.from || {})) {
      const fd = parse(from);
      text(c, `↪${fd.getMonth() + 1}/${fd.getDate()}`, 586, T.top + r * T.rowH + 16, '400 13px', C.muted, 'right');
    }
    for (const [r, s] of Object.entries(day.status || {})) {
      const cy = T.top + r * T.rowH + T.rowH / 2;
      drawMark(c, s, 70, cy);
      if (s === 'cancel') hline(c, T.prioX + 6, 584, cy, 'rgba(176,58,46,.55)', 2);
    }

    // 일정
    text(c, '일정', 620, 205, '700 24px', C.ink);
    hline(c, 620, 960, SC.top, C.ink, 1.5);
    const slots = (SC.to - SC.from) * 2;
    for (let k = 0; k <= slots; k++) {
      const y = SC.top + k * SC.slotH;
      if (k % 2 === 0) {
        if (k > 0) hline(c, 620, 960, y, C.line, 1.2);
        if (k < slots) text(c, String(SC.from + k / 2), 650, y + 26, '500 20px', C.muted, 'center');
      } else hline(c, SC.labelX, 960, y, C.faint, 1, [4, 5]);
    }
    vline(c, SC.labelX, SC.top, SC.top + slots * SC.slotH, C.line, 1.2);
  } else {
    text(c, '오늘의 기록', 46, 98, '700 34px', C.ink);
    text(c, `${d.getMonth() + 1}월 ${d.getDate()}일 ${WD[wd]}요일`, 46, 138, '400 24px', C.muted);
    hline(c, 40, 960, 172, C.ink, 2.5);
    for (let y = RP.top + RP.lineH; y <= RP.bottom; y += RP.lineH) hline(c, 40, 960, y, C.line, 1.2);
  }
}

/* ───────── 화면 배치 ───────── */
function layout() {
  const W = stage.clientWidth, H = stage.clientHeight;
  st.spread = st.view === 'spread' || (st.view === 'auto' && W > H && W >= 800);
  stage.classList.toggle('spread', st.spread);
  stage.classList.toggle('single', !st.spread);
  $('#sideTabs').hidden = st.spread;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.side === st.side));
  const padding = 28;
  st.scale = st.spread
    ? Math.min((W - padding) / (2 * PW), (H - padding) / PH)
    : Math.min((W - padding) / PW, 1.6);
  const dpr = window.devicePixelRatio || 1;
  for (const side of ['L', 'R']) {
    const pg = pages[side];
    const show = st.spread || st.side === side;
    pg.el.hidden = !show;
    if (!show) { for (const cv of [pg.bg, pg.ink, pg.live]) { cv.width = cv.height = 1; } pg.k = 0; continue; }
    pg.el.style.width = `${Math.round(PW * st.scale)}px`;
    pg.el.style.height = `${Math.round(PH * st.scale)}px`;
    let k = st.scale * dpr;
    const cap = st.spread ? 3.5e6 : 7e6;
    if (PW * PH * k * k > cap) k = Math.sqrt(cap / (PW * PH));
    pg.k = k;
    for (const cv of [pg.bg, pg.ink, pg.live]) {
      cv.width = Math.round(PW * k); cv.height = Math.round(PH * k);
      cv.getContext('2d').setTransform(k, 0, 0, k, 0, 0);
    }
  }
  renderAll();
}
function renderBg(side) { const pg = pages[side]; if (pg.k) drawTemplate(pg.bgx, side, st.date, st.day); }
function renderInk(side) {
  const pg = pages[side]; if (!pg.k) return;
  pg.inkx.clearRect(0, 0, PW, PH); drawInk(pg.inkx, st.day[side]);
}
function renderAll() { for (const s of ['L', 'R']) { renderBg(s); renderInk(s); } updateBar(); }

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
function summarize(day) {
  const rows = new Set();
  for (const s of day.L) {
    const b = bbox(s), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    if (cx > T.prioX && cx < T.x1 && cy >= T.top && cy < T.top + T.rows * T.rowH) rows.add(Math.floor((cy - T.top) / T.rowH));
  }
  const vals = Object.values(day.status || {});
  day.sum = {
    ink: day.L.length + day.R.length, tasks: rows.size,
    done: vals.filter((v) => v === 'done').length, fwd: vals.filter((v) => v === 'fwd').length,
  };
}
function markDirty() {
  st.day.updated = Date.now(); st.dirty = true;
  clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 400);
}
async function flushSave() {
  clearTimeout(saveTimer);
  if (!st.dirty) return;
  st.dirty = false;
  summarize(st.day);
  try { await DB.putMany([st.day]); } catch (e) { st.dirty = true; toast('저장하지 못했어요. 저장 공간을 확인해 주세요.'); console.error(e); }
}
async function goTo(date, side) {
  await flushSave();
  const token = ++st.loadToken;
  const rec = (await DB.get(date)) || newDay(date);
  if (token !== st.loadToken) return;
  rec.from = rec.from || {}; rec.fwd = rec.fwd || {}; rec.status = rec.status || {};
  st.date = date; st.day = rec; st.undo = []; st.redo = [];
  if (side) st.side = side;
  hideStatusMenu();
  if (side && !st.spread) layout(); else renderAll();
  stage.scrollTop = 0;
}
function step(dir) {
  if (!st.spread) {
    if (dir > 0 && st.side === 'L') { st.side = 'R'; layout(); stage.scrollTop = 0; return; }
    if (dir < 0 && st.side === 'R') { st.side = 'L'; layout(); stage.scrollTop = 0; return; }
    goTo(addDays(st.date, dir), dir > 0 ? 'L' : 'R');
  } else goTo(addDays(st.date, dir));
}

/* ───────── 되돌리기 ───────── */
function pushUndo(a) { st.undo.push(a); if (st.undo.length > 200) st.undo.shift(); st.redo = []; updateBar(); }
function apply(a, reverse) {
  const list = st.day[a.side];
  const adding = (a.op === 'add') !== reverse;
  if (adding) list.push(...a.strokes);
  else { const ids = new Set(a.strokes.map((s) => s.id)); st.day[a.side] = list.filter((s) => !ids.has(s.id)); }
  renderInk(a.side); markDirty();
}
function undo() { const a = st.undo.pop(); if (a) { apply(a, true); st.redo.push(a); } updateBar(); }
function redo() { const a = st.redo.pop(); if (a) { apply(a, false); st.undo.push(a); } updateBar(); }

/* ───────── 펜 입력 ───────── */
let active = null, liveRaf = 0, hintShown = false;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const r1 = (v) => Math.round(v * 10) / 10;

function toPage(e, side) {
  const r = pages[side].el.getBoundingClientRect();
  return { x: (e.clientX - r.left) / st.scale, y: (e.clientY - r.top) / st.scale };
}
function statusRowAt(side, x, y) {
  if (side !== 'L' || x < T.x0 - 6 || x > T.prioX || y < T.top) return -1;
  const row = Math.floor((y - T.top) / T.rowH);
  return row < T.rows ? row : -1;
}
function drawLive() {
  liveRaf = 0;
  if (!active || active.kind !== 'draw') return;
  const c = pages[active.side].livex;
  c.clearRect(0, 0, PW, PH); drawStroke(c, active.stroke);
}
function eraseAt(side, x, y) {
  const list = st.day[side], R = 12;
  const keep = [];
  let hit = false;
  for (const s of list) {
    const b = bbox(s), m = R + s.w;
    let gone = false;
    if (x > b[0] - m && x < b[2] + m && y > b[1] - m && y < b[3] + m) {
      const p = s.p, rr = (R + s.w / 2) ** 2;
      for (let i = 0; i < p.length; i += 3) {
        if ((p[i] - x) ** 2 + (p[i + 1] - y) ** 2 < rr) { gone = true; break; }
        if (i + 3 < p.length) { // 점 사이 선분도 확인
          const mx = (p[i] + p[i + 3]) / 2, my = (p[i + 1] + p[i + 4]) / 2;
          if ((mx - x) ** 2 + (my - y) ** 2 < rr) { gone = true; break; }
        }
      }
    }
    if (gone) { active.removed.push(s); hit = true; } else keep.push(s);
  }
  if (hit) { st.day[side] = keep; renderInk(side); }
}
function eraseAlong(side, pt) {
  const last = active.last || pt;
  const dist = Math.hypot(pt.x - last.x, pt.y - last.y), n = Math.max(1, Math.ceil(dist / 6));
  for (let i = 1; i <= n; i++) eraseAt(side, last.x + (pt.x - last.x) * i / n, last.y + (pt.y - last.y) * i / n);
  active.last = pt;
}

function onDown(e) {
  const side = e.currentTarget.dataset.side;
  const type = e.pointerType;
  if (type === 'pen' && !st.penSeen) { st.penSeen = true; ls('penSeen', '1'); }
  const drawer = type === 'pen' || type === 'mouse' || (type === 'touch' && st.fingerDraw && !st.penDown);
  if (active) {
    // 손가락 제스처 중 펜이 닿으면 펜 우선
    if (active.kind === 'touch' && type !== 'touch') active = null;
    else return;
  }
  if (type === 'touch' && st.penDown) return; // 손바닥 무시
  e.preventDefault();
  hideStatusMenu();
  const pt = toPage(e, side);
  if (drawer) {
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) { /* 무시 */ }
    if (type === 'pen') st.penDown = true;
    const erasing = st.tool === 'eraser' || (type === 'pen' && (e.buttons & 34));
    if (erasing) {
      active = { kind: 'erase', id: e.pointerId, side, removed: [], last: null };
      eraseAlong(side, pt);
      return;
    }
    const hl = st.tool === 'hl';
    const s = {
      id: uid(), t: hl ? 'hl' : 'pen', c: hl ? '#ffd84d' : st.color,
      w: hl ? 22 : WIDTHS[st.widthIdx], p: [r1(pt.x), r1(pt.y), type === 'pen' ? Math.round((e.pressure || 0.5) * 100) / 100 : 0.5],
    };
    if (type !== 'pen') s.f = 1;
    active = { kind: 'draw', id: e.pointerId, side, stroke: s, t0: Date.now(), x0: pt.x, y0: pt.y, far: false };
    if (!liveRaf) liveRaf = requestAnimationFrame(drawLive);
  } else {
    active = { kind: 'touch', id: e.pointerId, side, sx: e.clientX, sy: e.clientY, top0: stage.scrollTop, t0: Date.now(), moved: false };
  }
}

function onMove(e) {
  if (!active || e.pointerId !== active.id) return;
  e.preventDefault();
  if (active.kind === 'touch') {
    const dx = e.clientX - active.sx, dy = e.clientY - active.sy;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) active.moved = true;
    if (!st.spread && Math.abs(dy) > Math.abs(dx)) stage.scrollTop = active.top0 - dy;
    return;
  }
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of (evs.length ? evs : [e])) {
    const pt = toPage(ev, active.side);
    if (active.kind === 'erase') { eraseAlong(active.side, pt); continue; }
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
      const pt = toPage(e, a.side), row = statusRowAt(a.side, pt.x, pt.y);
      if (row >= 0) showStatusMenu(row);
    } else if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      step(dx < 0 ? 1 : -1);
    } else if (a.moved && !st.penSeen && !st.fingerDraw && !hintShown && stage.scrollTop === a.top0) {
      hintShown = true; toast('펜 없이 쓰려면 ⋯ 메뉴에서 ‘손가락으로도 쓰기’를 켜세요.');
    }
    return;
  }
  if (a.kind === 'erase') {
    if (a.removed.length) { pushUndo({ op: 'del', side: a.side, strokes: a.removed }); markDirty(); }
    return;
  }
  // 그리기 끝
  if (liveRaf) { cancelAnimationFrame(liveRaf); liveRaf = 0; }
  pages[a.side].livex.clearRect(0, 0, PW, PH);
  const row = statusRowAt(a.side, a.x0, a.y0);
  if (!a.far && row >= 0 && Date.now() - a.t0 < 600) { showStatusMenu(row); return; }
  st.day[a.side].push(a.stroke);
  if (a.stroke.t === 'hl') renderInk(a.side); else drawStroke(pages[a.side].inkx, a.stroke);
  pushUndo({ op: 'add', side: a.side, strokes: [a.stroke] });
  markDirty();
}

for (const side of ['L', 'R']) {
  const el = pages[side].el;
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
}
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
  const r = pages.L.el.getBoundingClientRect();
  const x = r.left + T.prioX * st.scale + 8, y = r.top + (T.top + row * T.rowH) * st.scale;
  const mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = `${Math.min(x, innerWidth - mw - 8)}px`;
  m.style.top = `${Math.max(8, Math.min(y, innerHeight - mh - 8))}px`;
}
function hideStatusMenu() { $('#statusMenu').hidden = true; menuRow = -1; }

function rowOf(s, x0, x1) {
  const b = bbox(s), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  if (cx < x0 || cx > x1 || cy < T.top || cy >= T.top + T.rows * T.rowH) return -1;
  return Math.floor((cy - T.top) / T.rowH);
}
async function forwardRow(row) {
  const strokes = st.day.L.filter((s) => rowOf(s, T.prioX - 4, T.x1) === row);
  if (!strokes.length) return true; // 쓴 게 없으면 표시만
  const next = addDays(st.date, 1);
  await flushSave();
  const nd = (await DB.get(next)) || newDay(next);
  nd.status = nd.status || {}; nd.from = nd.from || {};
  const used = new Set(Object.keys(nd.status).map(Number));
  for (const s of nd.L) { const r = rowOf(s, T.x0, T.x1); if (r >= 0) used.add(r); }
  Object.keys(nd.from).forEach((r) => used.add(Number(r)));
  let target = -1;
  for (let r = 0; r < T.rows; r++) if (!used.has(r)) { target = r; break; }
  if (target < 0) { toast('다음날 우선업무 목록이 꽉 차서 옮기지 못했어요.'); return false; }
  const dy = (target - row) * T.rowH;
  for (const s of strokes) {
    const p = s.p.slice();
    for (let i = 1; i < p.length; i += 3) p[i] = r1(p[i] + dy);
    nd.L.push({ ...s, id: uid(), p });
  }
  nd.from[target] = st.date; nd.updated = Date.now();
  summarize(nd);
  await DB.putMany([nd]);
  st.day.fwd[row] = `${next}#${target}`;
  const d = parse(next);
  toast(`${d.getMonth() + 1}월 ${d.getDate()}일 목록 ${target + 1}번째 줄로 옮겨 적었어요.`);
  return true;
}
$('#statusMenu').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b || menuRow < 0) return;
  const row = menuRow, s = b.dataset.s, date = st.date;
  hideStatusMenu();
  if (s === 'fwd' && !st.day.fwd[row]) { if (!(await forwardRow(row)) || st.date !== date) return; }
  if (s === 'none') delete st.day.status[row]; else st.day.status[row] = s;
  renderBg('L'); markDirty();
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
  const recs = new Map((await DB.range(first, last)).map((r) => [r.date, r]));
  const g = $('#mGrid'); g.innerHTML = '';
  WD.forEach((w, i) => { const el = document.createElement('div'); el.className = `wd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}`; el.textContent = w; g.append(el); });
  const lead = new Date(y, m, 1).getDay(), days = new Date(y, m + 1, 0).getDate();
  for (let i = 0; i < lead; i++) { const el = document.createElement('div'); el.className = 'day blank'; g.append(el); }
  const t = today();
  for (let i = 1; i <= days; i++) {
    const ds = fmt(new Date(y, m, i)), wd = (lead + i - 1) % 7, rec = recs.get(ds), sum = rec && rec.sum;
    const el = document.createElement('button');
    el.className = `day${wd === 0 ? ' sun' : wd === 6 ? ' sat' : ''}${ds === t ? ' today' : ''}${ds === st.date ? ' sel' : ''}`;
    let info = '';
    if (sum && (sum.tasks || sum.done)) info = `<span class="s">✓ ${sum.done}/${Math.max(sum.tasks, sum.done)}</span>`;
    else if (sum && sum.ink) info = '<span class="dot"></span>';
    el.innerHTML = `<span class="n">${i}</span>${info}`;
    el.onclick = () => { closePanels(); goTo(ds, 'L'); };
    g.append(el);
  }
}
$('#mPrev').onclick = () => { monthCursor.setMonth(monthCursor.getMonth() - 1); renderMonth(); };
$('#mNext').onclick = () => { monthCursor.setMonth(monthCursor.getMonth() + 1); renderMonth(); };
$('#mToday').onclick = () => { closePanels(); goTo(today(), 'L'); };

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
  $('#viewSel').value = st.view;
  const lb = Number(ls('lastBackup') || 0);
  const days = lb ? Math.floor((Date.now() - lb) / 864e5) : -1;
  $('#backupInfo').textContent = lb ? `마지막 백업: ${days === 0 ? '오늘' : `${days}일 전`}` : '아직 백업한 적이 없어요.';
  openPanel('menuPanel');
}
$('#fingerChk').onchange = (e) => { st.fingerDraw = e.target.checked; ls('finger', st.fingerDraw ? '1' : '0'); };
$('#viewSel').onchange = (e) => { st.view = e.target.value; ls('view', st.view); layout(); };
$('#helpBtn').onclick = () => openPanel('helpPanel');

/* ───────── 내보내기·불러오기 ───────── */
async function shareOrDownload(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPad|iPhone|Android|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document) {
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
  const days = (await DB.all()).filter((d) => d.L.length || d.R.length || Object.keys(d.status || {}).length);
  const blob = new Blob([JSON.stringify({ app: 'haru-diary', version: 1, exported: new Date().toISOString(), days })], { type: 'application/json' });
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
    for (const imp of data.days) {
      if (!/^\d{4}-\d\d-\d\d$/.test(imp.date)) continue;
      const cur = await DB.get(imp.date);
      if (!cur) { out.push({ ...newDay(imp.date), ...imp }); continue; }
      const merged = { ...cur, status: { ...cur.status, ...imp.status }, fwd: { ...cur.fwd, ...imp.fwd }, from: { ...cur.from, ...imp.from }, updated: Math.max(cur.updated || 0, imp.updated || 0) };
      for (const side of ['L', 'R']) {
        const ids = new Set(cur[side].map((s) => s.id));
        merged[side] = cur[side].concat((imp[side] || []).filter((s) => !ids.has(s.id)));
      }
      summarize(merged);
      out.push(merged);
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
  const c = document.createElement('canvas'); c.width = PW * 2; c.height = PH;
  const x = c.getContext('2d');
  ['L', 'R'].forEach((side, i) => {
    x.save(); x.translate(i * PW, 0); drawTemplate(x, side, st.date, st.day); drawInk(x, st.day[side]); x.restore();
  });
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
$('#prevDay').onclick = () => goTo(addDays(st.date, -1), 'L');
$('#nextDay').onclick = () => goTo(addDays(st.date, 1), 'L');
$('#todayBtn').onclick = () => goTo(today(), 'L');
$('#dateBtn').onclick = openMonth;
$('#menuBtn').onclick = openMenu;
document.querySelectorAll('.tab').forEach((b) => b.onclick = () => { st.side = b.dataset.side; layout(); stage.scrollTop = 0; });

document.addEventListener('keydown', (e) => {
  if (!$('#sheet').hidden) { if (e.key === 'Escape') closePanels(); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (e.key === 'ArrowRight') step(1);
  else if (e.key === 'ArrowLeft') step(-1);
});

let resizeTimer = 0;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layout, 120); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSave();
  else if (st.lastToday && st.lastToday !== today() && st.date === st.lastToday) goTo(today(), 'L'); // 자정 넘겨 다시 열면 오늘로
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
  await goTo(today(), 'L');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!ls('seenHelp')) { ls('seenHelp', '1'); openPanel('helpPanel'); }
})();
