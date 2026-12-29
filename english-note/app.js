// 영어 과제 노트 — 손글씨 노트 (두 쪽 = 한 주)
//  모든 칸은 펜으로 쓰고, 쓴 글씨가 그대로 남는다 (글자로 바꾸지 않음).
//  왼쪽 쪽: 반 접은 칸 (한글 뜻 | English) + 영상 소감
//  오른쪽 쪽: 수업 노트
//  줄 수는 늘리고 줄일 수 있다. 펜/연필/형광펜, 색, 굵기, 지우개, 되돌리기.
//  펜(애플펜슬·S펜)만 쓰이고 손가락·손바닥은 무시 (설정에서 손가락 쓰기 켤 수 있음).

const STORE_KEY = "english-note-v1";
const $app = document.getElementById("app");
const ROW = 82; // 한 줄 높이 (쪽 너비 = 1000)

/* ================================================================
   저장: 설정·과제 체크는 localStorage, 손글씨·녹음은 IndexedDB
   ================================================================ */
const defaults = () => ({
  weeks: {},
  settings: {
    order: "ko-en",
    tenStart: 1,
    classDays: "월·수·금",
    classTime: "오후 11시",
    curriculum: "Momentum A",
    fingerDraw: false, // 손가락으로도 쓰기
    fingerTaps: false, // 손가락 두 번 톡 = 지우개, 두 손가락 톡 = 되돌리기 (손바닥이 잘못 잡혀서 기본은 끔)
    penTaps: false, // 펜 끝으로 톡톡 = 펜↔지우개 (기본은 끔, 지우개는 버튼으로)
  },
  pen: {
    tool: "pen",
    color: { pen: "#1f1f1f", pencil: "#444444", hl: "#ffe14d" },
    size: { pen: 2.4, pencil: 1.8, hl: 16, eraser: 14 },
    eraseMode: "part", // part: 닿은 부분만, stroke: 획 전체
  },
});

let state = load();
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    const d = defaults();
    const s = {
      ...d,
      ...saved,
      settings: { ...d.settings, ...(saved.settings || {}) },
      pen: {
        ...d.pen,
        ...(saved.pen || {}),
        color: { ...d.pen.color, ...(saved.pen?.color || {}) },
        size: { ...d.pen.size, ...(saved.pen?.size || {}) },
      },
    };
    for (const [k, w] of Object.entries(s.weeks || {})) if (!hasContent(w) && !w.tenEdited) delete s.weeks[k];
    return s;
  } catch {
    return defaults();
  }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 250);
}
function saveNow() {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    toast("저장 공간이 부족해요");
  }
}
addEventListener("pagehide", () => { saveNow(); flushInk(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") { saveNow(); flushInk(); } });

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);

function legacyCount(w) {
  return (w.phrases || []).filter((p) => p.ko || p.en).length + (w.reflections || []).length + (w.classes || []).length;
}
function hasContent(w) {
  return !!(w.hasInk || legacyCount(w) || Object.values(w.tasks || {}).some(Boolean) || w.reviewRec || w.refRecId || Object.values(w.counts || {}).some(Boolean));
}

const db = (() => {
  let p;
  const open = () =>
    (p ||= new Promise((res, rej) => {
      const r = indexedDB.open("english-note", 2);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains("rec")) d.createObjectStore("rec", { keyPath: "id" });
        if (!d.objectStoreNames.contains("ink")) d.createObjectStore("ink", { keyPath: "key" });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  const run = async (store, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req?.result);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    get: (s, k) => run(s, "readonly", (o) => o.get(k)),
    put: (s, v) => run(s, "readwrite", (o) => o.put(v)),
    del: (s, k) => run(s, "readwrite", (o) => o.delete(k)),
    all: (s) => run(s, "readonly", (o) => o.getAll()),
    clear: (s) => run(s, "readwrite", (o) => o.clear()),
  };
})();
navigator.storage?.persist?.().catch(() => {});

/* ================================================================
   날짜·주
   ================================================================ */
const pad2 = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
function parseYmd(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function mondayOf(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const ORD = ["첫", "둘", "셋", "넷", "다섯"];
const md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
const weekLabel = (key) => { const m = parseYmd(key); return `${m.getMonth() + 1}월 ${ORD[Math.ceil(m.getDate() / 7) - 1]}째주`; };
const weekRange = (key) => { const m = parseYmd(key); return `${md(m)} – ${md(addDays(m, 4))}`; };
const todayKey = () => ymd(mondayOf(new Date()));

let curWeek = todayKey();
function getWeek(key = curWeek) {
  if (!state.weeks[key]) {
    const prev = Object.keys(state.weeks).filter((k) => k < key && state.weeks[k].ten).sort().at(-1);
    const a = prev ? state.weeks[prev].ten.b + 1 : Number(state.settings.tenStart) || 1;
    state.weeks[key] = { ten: { a, b: a + 1 }, tasks: {}, counts: {} };
  }
  const w = state.weeks[key];
  w.tasks ||= {};
  w.counts ||= {};
  return w;
}

/* ================================================================
   화면 도우미
   ================================================================ */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props)
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "style") el.style.cssText = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k.startsWith("data-") || k.startsWith("aria-") || k === "for") el.setAttribute(k, v);
      else if (k in el) el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
let toastTimer = null;
function toast(msg, ms = 2200) {
  document.querySelector(".toast:not(#recbar)")?.remove();
  const t = h("div", { class: "toast" }, msg);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), ms);
}
function modal(title, ...content) {
  const ov = h("div", { class: "overlay", onclick: (e) => e.target === ov && ov.remove() });
  ov.append(h("div", { class: "modal" }, title && h("h3", null, title), ...content));
  document.body.append(ov);
  return ov;
}
function download(blob, name) {
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const dotText = (n) => "●".repeat(Math.min(n || 0, 5)) + "○".repeat(5 - Math.min(n || 0, 5));

/* ================================================================
   손글씨 데이터 (IndexedDB "ink": key = "주|칸")
   ================================================================ */
const inkMap = new Map(); // key → Promise<{key, rows, strokes}>
function loadInk(key, defRows = 10) {
  if (!inkMap.has(key)) inkMap.set(key, db.get("ink", key).catch(() => null).then((r) => r || { key, rows: defRows, strokes: [] }));
  return inkMap.get(key);
}
const inkTimers = new Map();
const inkPending = new Map();
function saveInk(d) {
  inkPending.set(d.key, d);
  clearTimeout(inkTimers.get(d.key));
  inkTimers.set(d.key, setTimeout(() => writeInk(d.key), 400));
  if (d.strokes.length) {
    const w = getWeek(d.key.split("|")[0]);
    if (!w.hasInk) { w.hasInk = true; save(); }
  }
}
function writeInk(key) {
  const d = inkPending.get(key);
  if (!d) return;
  inkPending.delete(key);
  clearTimeout(inkTimers.get(key));
  db.put("ink", { key: d.key, rows: d.rows, strokes: d.strokes, updated: Date.now() }).catch((e) => toast("손글씨 저장 실패: " + e.message, 4000));
}
function flushInk() {
  for (const k of [...inkPending.keys()]) writeInk(k);
}

/* ---------- 그리기 ---------- */
const PX = (p, i) => p[i * 3], PY = (p, i) => p[i * 3 + 1];
const mid = (p, i) => [(PX(p, i) + PX(p, i + 1)) / 2, (PY(p, i) + PY(p, i + 1)) / 2];
const penWidth = (s, pr) => (s.t === "pen" ? s.w * (0.55 + 0.9 * (pr ?? 0.5)) : s.w);
function styleFor(c, s) {
  c.lineCap = "round";
  c.lineJoin = "round";
  c.strokeStyle = c.fillStyle = s.c;
  c.globalAlpha = s.t === "hl" ? 0.38 : s.t === "pencil" ? 0.78 : 1;
  c.globalCompositeOperation = s.t === "hl" ? "multiply" : "source-over";
}
function penSeg(c, s, i) {
  const p = s.p;
  c.lineWidth = penWidth(s, (p[(i - 1) * 3 + 2] + p[i * 3 + 2]) / 2);
  c.beginPath();
  if (i === 1) {
    c.moveTo(PX(p, 0), PY(p, 0));
    const m = mid(p, 0);
    c.lineTo(m[0], m[1]);
  } else {
    const a = mid(p, i - 2), b = mid(p, i - 1);
    c.moveTo(a[0], a[1]);
    c.quadraticCurveTo(PX(p, i - 1), PY(p, i - 1), b[0], b[1]);
  }
  c.stroke();
}
function penEnd(c, s) {
  const p = s.p, n = p.length / 3;
  if (n < 2) return;
  const m = mid(p, n - 2);
  c.lineWidth = penWidth(s, p[(n - 1) * 3 + 2]);
  c.beginPath();
  c.moveTo(m[0], m[1]);
  c.lineTo(PX(p, n - 1), PY(p, n - 1));
  c.stroke();
}
function drawStroke(c, s) {
  const p = s.p, n = p.length / 3;
  if (!n) return;
  c.save();
  styleFor(c, s);
  if (n === 1) {
    c.beginPath();
    c.arc(p[0], p[1], penWidth(s, p[2]) / 2, 0, Math.PI * 2);
    c.fill();
  } else if (s.t === "pen") {
    for (let i = 1; i < n; i++) penSeg(c, s, i);
    penEnd(c, s);
  } else {
    c.lineWidth = s.w;
    c.beginPath();
    c.moveTo(PX(p, 0), PY(p, 0));
    let m = mid(p, 0);
    c.lineTo(m[0], m[1]);
    for (let i = 1; i < n - 1; i++) {
      m = mid(p, i);
      c.quadraticCurveTo(PX(p, i), PY(p, i), m[0], m[1]);
    }
    c.lineTo(PX(p, n - 1), PY(p, n - 1));
    c.stroke();
  }
  c.restore();
}
function bbox(s) {
  if (s._b) return s._b;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < s.p.length; i += 3) {
    x0 = Math.min(x0, s.p[i]); x1 = Math.max(x1, s.p[i]);
    y0 = Math.min(y0, s.p[i + 1]); y1 = Math.max(y1, s.p[i + 1]);
  }
  Object.defineProperty(s, "_b", { value: [x0, y0, x1, y1], enumerable: false, configurable: true, writable: true });
  return s._b;
}
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function hits(s, x, y, r) {
  const [x0, y0, x1, y1] = bbox(s);
  const rr = r + s.w / 2;
  if (x < x0 - rr || x > x1 + rr || y < y0 - rr || y > y1 + rr) return false;
  const p = s.p, n = p.length / 3;
  if (n === 1) return Math.hypot(x - p[0], y - p[1]) <= rr;
  for (let i = 1; i < n; i++) if (segDist(x, y, PX(p, i - 1), PY(p, i - 1), PX(p, i), PY(p, i)) <= rr) return true;
  return false;
}

/* ---------- 되돌리기 ---------- */
const undoStack = [];
const redoStack = [];
function pushUndo(a) {
  undoStack.push(a);
  if (undoStack.length > 300) undoStack.shift();
  redoStack.length = 0;
}
async function applyAction(a, reverse) {
  const d = await loadInk(a.key);
  if (a.before) d.strokes.splice(0, d.strokes.length, ...(reverse ? a.before : a.after));
  if (a.add) {
    if (reverse) { const i = d.strokes.lastIndexOf(a.add); if (i >= 0) d.strokes.splice(i, 1); }
    else d.strokes.push(a.add);
  }
  if (a.removed) {
    if (reverse) for (const r of [...a.removed].reverse()) d.strokes.splice(Math.min(r.i, d.strokes.length), 0, r.s);
    else for (const r of a.removed) { const i = d.strokes.indexOf(r.s); if (i >= 0) d.strokes.splice(i, 1); }
  }
  pads.get(a.key)?.redraw();
  saveInk(d);
}
async function undo() {
  const a = undoStack.pop();
  if (!a) return toast("되돌릴 게 없어요", 1200);
  await applyAction(a, true);
  redoStack.push(a);
  toast("↶ 되돌렸어요", 900);
}
async function redo() {
  const a = redoStack.pop();
  if (!a) return toast("다시 할 게 없어요", 1200);
  await applyAction(a, false);
  undoStack.push(a);
}

/* ---------- 노트 칸 (Pad) ---------- */
const pads = new Map(); // key → 화면에 있는 칸
let penActiveUntil = 0; // 펜으로 쓰는 중이면 손바닥 터치 무시
let penLastSeen = 0; // 펜을 마지막으로 쓴 때

class Pad {
  constructor(key, kind, defRows) {
    this.key = key;
    this.kind = kind; // phr(반 접은 칸) | ruled(줄 노트)
    this.el = h("div", { class: "pad pad-" + kind });
    this.cv = h("canvas", { class: "ink" });
    this.live = h("canvas", { class: "live" });
    this.covers = h("div", { class: "covers" });
    this.el.append(this.cv, this.live, this.covers);
    this.data = null;
    this.scale = 1;
    this.lastW = 0;
    this.lastRows = 0;
    this.onlayout = null;
    pads.get(key)?.destroy();
    pads.set(key, this);
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(this.el);
    loadInk(key, defRows).then((d) => { this.data = d; this.layout(true); });
    attachInput(this);
  }
  destroy() {
    this.ro.disconnect();
    if (pads.get(this.key) === this) pads.delete(this.key);
  }
  layout(force) {
    if (!this.data) return;
    const w = this.el.clientWidth;
    if (!w) return;
    if (!force && w === this.lastW && this.data.rows === this.lastRows) return;
    this.lastW = w;
    this.lastRows = this.data.rows;
    this.scale = w / 1000;
    const rowPx = ROW * this.scale;
    const hpx = Math.round(this.data.rows * rowPx);
    this.el.style.height = hpx + "px";
    this.el.style.setProperty("--row", rowPx + "px");
    const dpr = Math.min(devicePixelRatio || 1, 3);
    for (const c of [this.cv, this.live]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(hpx * dpr);
      c.style.width = w + "px";
      c.style.height = hpx + "px";
    }
    this.redraw();
    this.onlayout?.(rowPx);
  }
  ctx(c) {
    const x = c.getContext("2d");
    const k = Math.min(devicePixelRatio || 1, 3) * this.scale;
    x.setTransform(k, 0, 0, k, 0, 0);
    return x;
  }
  clear(c) {
    const x = c.getContext("2d");
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.clearRect(0, 0, c.width, c.height);
  }
  redraw() {
    if (!this.data) return;
    this.clear(this.cv);
    const c = this.ctx(this.cv);
    for (const s of this.data.strokes) drawStroke(c, s);
  }
  setRows(n) {
    this.data.rows = Math.max(1, Math.min(200, n));
    saveInk(this.data);
    this.layout(true);
  }
}

function eventPoint(pad, e) {
  const r = pad.cv.getBoundingClientRect();
  return {
    x: Math.round(((e.clientX - r.left) / pad.scale) * 10) / 10,
    y: Math.round(((e.clientY - r.top) / pad.scale) * 10) / 10,
    p: e.pointerType === "pen" ? Math.round((e.pressure || 0.5) * 100) / 100 : 0.5,
  };
}
const canDraw = (e) => e.pointerType === "pen" || e.pointerType === "mouse" || state.settings.fingerDraw;
// 아이패드(사파리)는 펜 입력을 터치 이벤트(touchType "stylus")로 직접 받는다.
// 포인터 이벤트로 받으면 손바닥이 닿을 때 손바닥 좌표가 펜 획에 섞이는 문제가 있다.
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isPalm = (t) => (t.radiusX || 0) > 28 || (t.radiusY || 0) > 28;
const MAX_JUMP = 160; // 한 번에 이만큼(쪽 너비 1000 기준) 넘게 튀는 점은 버림

function attachInput(pad) {
  const el = pad.el;
  let cur = null;

  function begin(e, id, kind, eraserBtn) {
    const tool = state.pen.tool;
    const eraser = tool === "eraser" || eraserBtn;
    cur = { id, kind, eraser, removed: [], last: null, t0: Date.now(), start: eventPoint(pad, e), far: 0 };
    if (eraser) eraseAt(pad, cur, e);
    else {
      const pt = eventPoint(pad, e);
      cur.last = pt;
      cur.stroke = { t: tool, c: state.pen.color[tool], w: state.pen.size[tool], p: [pt.x, pt.y, pt.p] };
    }
  }
  function move(e) {
    const pt = eventPoint(pad, e);
    if (cur.last && Math.hypot(pt.x - cur.last.x, pt.y - cur.last.y) > MAX_JUMP) return; // 손바닥 등으로 튄 점
    cur.far = Math.max(cur.far, Math.hypot(pt.x - cur.start.x, pt.y - cur.start.y));
    cur.last = pt;
    if (cur.eraser) eraseAt(pad, cur, e);
    else addPoint(pad, cur.stroke, e);
  }
  function finish() {
    if (!cur) return;
    const c = cur;
    cur = null;
    const tap = c.kind !== "touch" && c.kind !== "mouse" && !c.fromFinger && Date.now() - c.t0 < 220 && c.far < 6 && !c.removed.length;
    finishStroke(pad, c);
    if (tap && state.settings.penTaps) penTap(pad, c);
  }

  /* ---- 포인터 이벤트: 마우스, 갤럭시탭 S펜, (켜면) 손가락 ---- */
  el.addEventListener("pointerdown", (e) => {
    if (IS_IOS && e.pointerType !== "mouse") return; // 아이패드 펜·손가락은 터치 이벤트에서
    if (e.pointerType === "pen") { penActiveUntil = Infinity; penLastSeen = Date.now(); }
    if (!pad.data || cur || !canDraw(e) || e.target.closest(".cover")) return;
    if (e.pointerType === "touch" && e.width > 40) return; // 손바닥
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch {}
    // S펜 옆 버튼·지우개 끝을 누른 채 쓰면 지우개
    begin(e, e.pointerId, e.pointerType, e.button === 5 || !!(e.buttons & 32) || (e.pointerType === "pen" && !!(e.buttons & 2)));
  });
  el.addEventListener("pointermove", (e) => {
    if (!cur || cur.kind === "ios" || e.pointerId !== cur.id || e.pointerType !== cur.kind) return;
    e.preventDefault();
    const list = e.getCoalescedEvents?.();
    for (const ev of list && list.length ? list : [e]) if (ev.pointerType === cur.kind) move(ev);
  });
  const end = (e) => {
    if (e.pointerType === "pen" && !IS_IOS) penActiveUntil = Date.now() + 700;
    if (!cur || cur.kind === "ios" || e.pointerId !== cur.id) return;
    finish();
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
  el.addEventListener("lostpointercapture", end);

  /* ---- 터치 이벤트: 아이패드 애플펜슬, 손바닥 무시, 손가락 스크롤·제스처 ---- */
  const asPen = (t) => ({ clientX: t.clientX, clientY: t.clientY, pointerType: "pen", pressure: t.force > 0 ? t.force : 0.5 });
  const usable = (t) => t.touchType === "stylus" || (state.settings.fingerDraw && !isPalm(t));
  el.addEventListener("touchstart", (e) => {
    const ts = [...e.changedTouches];
    const stylus = ts.find((t) => t.touchType === "stylus");
    if (stylus) { penActiveUntil = Infinity; penLastSeen = Date.now(); }
    if (stylus || state.settings.fingerDraw || Date.now() < penActiveUntil || ts.some(isPalm)) {
      e.preventDefault();
      gesture = null;
      if (IS_IOS && pad.data && !e.target.closest(".cover")) {
        const t = ts.find(usable);
        if (t && (!cur || (t.touchType === "stylus" && cur.fromFinger))) {
          if (cur) finish();
          begin(asPen(t), t.identifier, "ios", false);
          cur.fromFinger = t.touchType !== "stylus";
        }
      }
      return;
    }
    fingerGesture(e, "start");
  }, { passive: false });
  el.addEventListener("touchmove", (e) => {
    if (cur && cur.kind === "ios") {
      e.preventDefault();
      for (const t of e.changedTouches) if (t.identifier === cur.id) move(asPen(t));
      return;
    }
    const stylus = [...e.touches].some((t) => t.touchType === "stylus");
    if (stylus || state.settings.fingerDraw || Date.now() < penActiveUntil || [...e.touches].some(isPalm)) { e.preventDefault(); gesture = null; return; }
    fingerGesture(e, "move");
  }, { passive: false });
  const tend = (e) => {
    if ([...e.changedTouches].some((t) => t.touchType === "stylus")) penActiveUntil = Date.now() + 700;
    if (cur && cur.kind === "ios" && [...e.changedTouches].some((t) => t.identifier === cur.id)) { e.preventDefault(); finish(); return; }
    fingerGesture(e, "end");
  };
  el.addEventListener("touchend", tend, { passive: false });
  el.addEventListener("touchcancel", tend, { passive: false });
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}

/* 펜 끝으로 같은 곳을 빠르게 톡톡 = 펜↔지우개 (애플펜슬 두 번 탭은 웹에 신호가 오지 않아서 대신) */
let lastPenTap = null;
function penTap(pad, c) {
  const now = Date.now();
  const prev = lastPenTap;
  lastPenTap = { pad, at: now, x: c.start.x, y: c.start.y, stroke: c.stroke || null };
  if (!prev || prev.pad !== pad || now - prev.at > 400 || Math.hypot(prev.x - c.start.x, prev.y - c.start.y) > 22) return;
  lastPenTap = null;
  // 톡톡 찍힌 점 두 개는 지운다
  for (const s of [prev.stroke, c.stroke]) {
    if (!s) continue;
    const i = pad.data.strokes.lastIndexOf(s);
    if (i >= 0) pad.data.strokes.splice(i, 1);
    const u = undoStack.findLastIndex((a) => a.add === s);
    if (u >= 0) undoStack.splice(u, 1);
  }
  pad.redraw();
  saveInk(pad.data);
  toggleEraser();
}

function addPoint(pad, s, e) {
  const pt = eventPoint(pad, e);
  const p = s.p, n = p.length / 3;
  if (Math.hypot(pt.x - p[(n - 1) * 3], pt.y - p[(n - 1) * 3 + 1]) < 0.7) return;
  p.push(pt.x, pt.y, pt.p);
  if (s.t === "pen") {
    const c = pad.ctx(pad.cv);
    c.save();
    styleFor(c, s);
    penSeg(c, s, n);
    c.restore();
  } else {
    pad.clear(pad.live);
    drawStroke(pad.ctx(pad.live), s);
  }
}
function finishStroke(pad, cur) {
  pad.clear(pad.live);
  if (cur.eraser) {
    if (cur.removed.length) { pushUndo({ key: pad.key, before: cur.before, after: pad.data.strokes.slice() }); saveInk(pad.data); }
    return;
  }
  const s = cur.stroke;
  const c = pad.ctx(pad.cv);
  if (s.t === "pen" && s.p.length > 3) { c.save(); styleFor(c, s); penEnd(c, s); c.restore(); }
  else drawStroke(c, s);
  pad.data.strokes.push(s);
  pushUndo({ key: pad.key, add: s });
  saveInk(pad.data);
}
/** 지우개 원 안에 든 부분만 잘라 내고 남은 조각들을 돌려준다 */
function cutStroke(s, x, y, rr) {
  const p = s.p, n = p.length / 3;
  if (n === 1) return [];
  const pts = [[p[0], p[1], p[2]]];
  const step = Math.max(0.6, rr / 5);
  for (let i = 1; i < n; i++) {
    const ax = PX(p, i - 1), ay = PY(p, i - 1), bx = PX(p, i), by = PY(p, i);
    const ap = p[(i - 1) * 3 + 2], bp = p[i * 3 + 2];
    if (segDist(x, y, ax, ay, bx, by) <= rr + step) {
      const k = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
      for (let j = 1; j < k; j++) { const f = j / k; pts.push([ax + (bx - ax) * f, ay + (by - ay) * f, ap + (bp - ap) * f]); }
    }
    pts.push([bx, by, bp]);
  }
  const pieces = [];
  let run = [];
  const flush = () => { if (run.length >= 2) pieces.push({ t: s.t, c: s.c, w: s.w, p: run.flat().map((v) => Math.round(v * 100) / 100) }); run = []; };
  for (const q of pts) {
    if (Math.hypot(q[0] - x, q[1] - y) <= rr) flush();
    else run.push(q);
  }
  flush();
  return pieces;
}
function eraseAt(pad, cur, e) {
  const pt = eventPoint(pad, e);
  const r = state.pen.size.eraser;
  const st = pad.data.strokes;
  if (!cur.before) cur.before = st.slice();
  const whole = state.pen.eraseMode === "stroke";
  let any = false;
  for (let i = st.length - 1; i >= 0; i--) {
    const s = st[i];
    if (!hits(s, pt.x, pt.y, r)) continue;
    any = true;
    if (whole) st.splice(i, 1);
    else st.splice(i, 1, ...cutStroke(s, pt.x, pt.y, r + s.w / 2));
  }
  if (any) { cur.removed.push(1); pad.redraw(); }
  pad.clear(pad.live);
  const c = pad.ctx(pad.live);
  c.strokeStyle = "rgba(60,60,60,.6)";
  c.lineWidth = 1;
  c.beginPath();
  c.arc(pt.x, pt.y, r, 0, Math.PI * 2);
  c.stroke();
}

/* ---------- 손가락 제스처: 두 번 톡 = 펜↔지우개, 두 손가락 톡 = 되돌리기 ---------- */
let gesture = null;
let lastTap = 0;
function fingerGesture(e, phase) {
  if (!state.settings.fingerTaps || Date.now() - penLastSeen < 3000) return;
  if (phase === "start") {
    const t = e.touches[0];
    if (!gesture) gesture = { t: Date.now(), max: 0, x: t.clientX, y: t.clientY, moved: false };
    gesture.max = Math.max(gesture.max, e.touches.length);
  } else if (phase === "move") {
    if (!gesture) return;
    const t = e.touches[0];
    if (Math.hypot(t.clientX - gesture.x, t.clientY - gesture.y) > 12) gesture.moved = true;
  } else {
    if (!gesture || e.touches.length) return;
    const ok = !gesture.moved && Date.now() - gesture.t < 300;
    if (ok && gesture.max === 2) { undo(); lastTap = 0; }
    else if (ok && gesture.max === 1) {
      if (Date.now() - lastTap < 380) { toggleEraser(); lastTap = 0; }
      else lastTap = Date.now();
    }
    gesture = null;
  }
}
const TOOL_NAMES = { pen: "펜", pencil: "연필", hl: "형광펜", eraser: "지우개" };
let lastDrawTool = "pen";
function setTool(t) {
  if (t !== "eraser") lastDrawTool = t;
  state.pen.tool = t;
  save();
  refreshToolbar();
}
function toggleEraser() {
  setTool(state.pen.tool === "eraser" ? lastDrawTool : "eraser");
  toast(state.pen.tool === "eraser" ? "🧽 지우개" : "✒️ " + TOOL_NAMES[state.pen.tool], 900);
}

/* ================================================================
   녹음
   ================================================================ */
const fmt = (s) => `${Math.floor(s / 60)}:${pad2(Math.floor(s % 60))}`;
const recorder = {
  mr: null,
  started: 0,
  timer: null,
  async start(onDone) {
    if (this.mr) this.stop();
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error("이 브라우저는 녹음을 지원하지 않아요");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((t) => MediaRecorder.isTypeSupported?.(t)) || "";
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = [];
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: (mr.mimeType || mime || "audio/webm").split(";")[0] });
      this.mr = null;
      clearInterval(this.timer);
      drawRecBar();
      if (blob.size) onDone(blob);
    };
    mr.start(1000);
    this.mr = mr;
    this.started = Date.now();
    this.timer = setInterval(drawRecBar, 500);
    drawRecBar();
  },
  stop() {
    if (this.mr && this.mr.state !== "inactive") this.mr.stop();
  },
  get active() {
    return !!this.mr;
  },
};
function drawRecBar() {
  let bar = document.getElementById("recbar");
  if (!recorder.active) return bar?.remove();
  if (!bar) {
    bar = h("div", { id: "recbar", class: "toast", style: "background:#c0392b;display:flex;gap:.7rem;align-items:center" });
    document.body.append(bar);
  }
  bar.replaceChildren(
    h("span", null, `● 녹음 중 ${fmt((Date.now() - recorder.started) / 1000)}`),
    h("button", { class: "pill", style: "border-color:#fff", onclick: () => recorder.stop() }, "■ 멈추기")
  );
}
async function shareRec(rec, name) {
  const ext = rec.mime?.includes("mp4") ? "m4a" : "webm";
  const file = new File([rec.blob], `${name}.${ext}`, { type: rec.mime || rec.blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); } catch {}
  } else download(file, file.name);
}
function recWidget({ getId, setId, name }) {
  const wrap = h("span", { class: "rec" });
  let url = null;
  async function draw() {
    const id = getId();
    const rec = id ? await db.get("rec", id).catch(() => null) : null;
    if (url) URL.revokeObjectURL(url);
    url = null;
    wrap.replaceChildren();
    if (recorder.active) {
      wrap.append(h("button", { class: "btn on", onclick: () => recorder.stop() }, "■ 녹음 멈추기"));
      return;
    }
    if (rec) {
      url = URL.createObjectURL(rec.blob);
      wrap.append(
        h("audio", { controls: true, src: url, preload: "metadata" }),
        h("button", { class: "btn ghost", onclick: () => shareRec(rec, name()) }, "보내기"),
        h("button", { class: "btn ghost", onclick: start }, "다시 녹음")
      );
    } else wrap.append(h("button", { class: "btn", onclick: start }, "🎙 녹음"));
  }
  async function start() {
    if (getId() && !confirm("다시 녹음하면 전에 녹음한 것은 지워져요. 녹음할까요?")) return;
    try {
      await recorder.start(async (blob) => {
        const old = getId();
        const id = uid();
        await db.put("rec", { id, blob, mime: blob.type, created: Date.now(), name: name() });
        if (old) db.del("rec", old).catch(() => {});
        setId(id);
        saveNow();
        render();
        toast("녹음을 저장했어요. '보내기'로 인증할 수 있어요");
      });
      wrap.replaceChildren(h("button", { class: "btn on", onclick: () => recorder.stop() }, "■ 멈추기"));
    } catch (e) {
      alert("마이크를 쓸 수 없어요: " + (e.message || e));
    }
  }
  draw();
  return wrap;
}

/* ================================================================
   화면
   ================================================================ */
let tab = "note";
let notePage = "left";
let folded = false;
const revealed = new Set();
const wideMQ = matchMedia("(min-width: 900px)");
wideMQ.addEventListener?.("change", () => tab === "note" && render());

function render() {
  const y = scrollY;
  for (const p of [...pads.values()]) p.destroy();
  $app.replaceChildren(header(), h("div", { class: "body" }, tab === "note" ? viewNote() : tab === "week" ? viewWeek() : tab === "review" ? viewReview() : viewSettings()));
  scrollTo(0, y);
}

function header() {
  const go = (n) => {
    flushInk();
    curWeek = ymd(addDays(parseYmd(curWeek), 7 * n));
    revealed.clear();
    rv = null;
    render();
  };
  return h(
    "header",
    { class: "top" },
    h(
      "div",
      { class: "top-row" },
      h(
        "div",
        { class: "week-nav" },
        h("button", { class: "round", onclick: () => go(-1), "aria-label": "지난주" }, "◀"),
        h("button", { class: "week-title", onclick: openIndex }, weekLabel(curWeek), h("small", null, `${weekRange(curWeek)} · 목차 ▾`)),
        h("button", { class: "round", onclick: () => go(1), "aria-label": "다음 주" }, "▶")
      ),
      curWeek !== todayKey() && h("button", { class: "pill", onclick: () => { flushInk(); curWeek = todayKey(); rv = null; render(); } }, "이번 주"),
      h(
        "nav",
        { class: "tabs" },
        [["note", "📒 노트"], ["week", "✅ 과제"], ["review", "🔁 복습"], ["settings", "⚙️"]].map(([k, t]) =>
          h("button", { class: "tab" + (tab === k ? " on" : ""), onclick: () => { flushInk(); tab = k; render(); scrollTo(0, 0); } }, t)
        )
      )
    ),
    tab === "note" && toolbar()
  );
}

/* ---------- 펜 도구 막대 ---------- */
const PALETTE = {
  pen: ["#1f1f1f", "#2c4bd1", "#d0312d", "#1f8a4c", "#8a3fa0", "#e07a10"],
  pencil: ["#444444", "#2c4bd1", "#d0312d", "#1f8a4c", "#8a3fa0", "#e07a10"],
  hl: ["#ffe14d", "#7ee08a", "#ff9ecb", "#8fd3ff"],
};
const SIZES = { pen: [1.6, 2.4, 3.6], pencil: [1.2, 1.8, 2.8], hl: [10, 16, 24], eraser: [8, 14, 28] };

function toolbar() {
  const pen = state.pen;
  const t = pen.tool;
  const toolBtn = (k, icon) =>
    h("button", { class: "tool" + (t === k ? " on" : ""), title: TOOL_NAMES[k], onclick: () => setTool(k) }, h("span", { class: "ti" }, icon), h("span", { class: "tl" }, TOOL_NAMES[k]));
  const custom = !PALETTE[t]?.includes(pen.color[t]);
  return h(
    "div",
    { class: "toolbar" },
    h("div", { class: "tgroup" }, toolBtn("pen", "✒️"), toolBtn("pencil", "✏️"), toolBtn("hl", "🖍️"), toolBtn("eraser", "🧽")),
    t === "eraser" &&
      h("div", { class: "tgroup" },
        [["part", "닿은 부분만"], ["stroke", "획 전체"]].map(([m, label]) =>
          h("button", { class: "mini" + ((pen.eraseMode || "part") === m ? " on" : ""), onclick: () => { pen.eraseMode = m; save(); refreshToolbar(); } }, label))),
    t !== "eraser" &&
      h(
        "div",
        { class: "tgroup" },
        PALETTE[t].map((c) =>
          h("button", { class: "swatch" + (pen.color[t] === c ? " on" : ""), style: `background:${c}`, title: c, "aria-label": "색 " + c, onclick: () => { pen.color[t] = c; save(); refreshToolbar(); } })
        ),
        h("label", { class: "swatch custom" + (custom ? " on" : ""), title: "다른 색", style: `background:${custom ? pen.color[t] : "conic-gradient(red,yellow,lime,cyan,blue,magenta,red)"}` },
          h("input", { type: "color", value: pen.color[t], oninput: (e) => { pen.color[t] = e.target.value; save(); }, onchange: () => refreshToolbar() }))
      ),
    h(
      "div",
      { class: "tgroup" },
      SIZES[t].map((sz, i) =>
        h("button", { class: "size" + (Math.abs(pen.size[t] - sz) < 0.01 ? " on" : ""), title: ["얇게", "보통", "굵게"][i], onclick: () => { pen.size[t] = sz; save(); refreshToolbar(); } },
          h("span", { style: `width:${5 + i * 5}px;height:${5 + i * 5}px;background:${t === "eraser" ? "#fff;border:1.5px solid #555" : pen.color[t]}` }))
      ),
      h("input", {
        type: "range", class: "slider", min: SIZES[t][0] / 2, max: SIZES[t][2] * 1.6, step: t === "hl" || t === "eraser" ? 1 : 0.1, value: pen.size[t], title: "굵기",
        oninput: (e) => { pen.size[t] = Number(e.target.value); save(); },
        onchange: () => refreshToolbar(),
      })
    ),
    h(
      "div",
      { class: "tgroup" },
      h("button", { class: "tool", title: "되돌리기", onclick: undo }, h("span", { class: "ti" }, "↶"), h("span", { class: "tl" }, "되돌리기")),
      h("button", { class: "tool", title: "다시 하기", onclick: redo }, h("span", { class: "ti" }, "↷"), h("span", { class: "tl" }, "다시")),
      h("button", {
        class: "tool" + (state.settings.fingerDraw ? " on" : ""),
        title: "손가락으로도 쓰기",
        onclick: () => {
          state.settings.fingerDraw = !state.settings.fingerDraw;
          save();
          refreshToolbar();
          toast(state.settings.fingerDraw ? "손가락으로도 써져요 (화면 이동은 노트 밖에서)" : "펜으로만 써져요. 손가락은 화면 이동", 2500);
        },
      }, h("span", { class: "ti" }, "☝️"), h("span", { class: "tl" }, state.settings.fingerDraw ? "손가락 켬" : "펜만"))
    )
  );
}
function refreshToolbar() {
  document.querySelector(".toolbar")?.replaceWith(toolbar());
}

function openIndex() {
  const keys = Object.keys(state.weeks).filter((k) => hasContent(state.weeks[k]));
  if (!keys.includes(todayKey())) keys.push(todayKey());
  keys.sort().reverse();
  const ov = modal(
    "노트 목차",
    h(
      "div",
      { class: "week-list" },
      keys.map((k) =>
        h(
          "button",
          { class: k === curWeek ? "on" : "", onclick: () => { flushInk(); curWeek = k; rv = null; ov.remove(); render(); } },
          h("span", null, `${weekLabel(k)}  `, h("small", { style: "color:#999" }, weekRange(k))),
          h("small", { style: "color:#999" }, k === todayKey() ? "이번 주" : "")
        )
      )
    )
  );
}

/* ================================================================
   📒 노트
   ================================================================ */
function viewNote() {
  if (wideMQ.matches) return h("div", { class: "spread" }, leftPage(), h("div", { class: "spiral" }), rightPage());
  return h(
    "div",
    null,
    h(
      "div",
      { class: "page-switch" },
      h("button", { class: "tab" + (notePage === "left" ? " on" : ""), onclick: () => { notePage = "left"; render(); scrollTo(0, 0); } }, "왼쪽 쪽 · 문장/소감"),
      h("button", { class: "tab" + (notePage === "right" ? " on" : ""), onclick: () => { notePage = "right"; render(); scrollTo(0, 0); } }, "오른쪽 쪽 · 수업")
    ),
    notePage === "left" ? leftPage() : rightPage()
  );
}

function rowControls(pad) {
  const less = () => {
    const d = pad.data;
    if (!d || d.rows <= 1) return;
    const cut = (d.rows - 1) * ROW;
    const lost = d.strokes.filter((s) => (bbox(s)[1] + bbox(s)[3]) / 2 >= cut);
    if (lost.length && !confirm("마지막 줄에 쓴 글씨도 같이 지워져요. 줄일까요?")) return;
    if (lost.length) {
      const removed = lost.map((s) => ({ s, i: d.strokes.indexOf(s) }));
      for (const r of removed) d.strokes.splice(d.strokes.indexOf(r.s), 1);
      pushUndo({ key: d.key, removed });
    }
    pad.setRows(d.rows - 1);
  };
  return h(
    "div",
    { class: "row-ctl" },
    h("button", { class: "mini", onclick: () => pad.data && pad.setRows(pad.data.rows + 1) }, "+ 1줄"),
    h("button", { class: "mini", onclick: () => pad.data && pad.setRows(pad.data.rows + 5) }, "+ 5줄"),
    h("button", { class: "mini", onclick: less }, "− 1줄")
  );
}

function leftPage() {
  const w = getWeek();
  const names = state.settings.order === "en-ko" ? ["English", "한글 뜻"] : ["한글 뜻", "English"];
  const enSide = state.settings.order === "en-ko" ? "L" : "R";
  const phr = new Pad(`${curWeek}|phr`, "phr", 16);
  const dotsCol = h("div", { class: "dots-col" });
  phr.onlayout = (rowPx) => {
    // 5번 말하기 칸
    dotsCol.replaceChildren(
      ...Array.from({ length: phr.data.rows }, (_, r) => {
        const b = h("button", {
          class: "dots" + ((w.counts[r] || 0) >= 5 ? " done" : ""),
          style: `height:${rowPx}px`,
          title: "소리 내어 말할 때마다 눌러요 (5번)",
          onclick: () => {
            w.counts[r] = (w.counts[r] || 0) >= 5 ? 0 : (w.counts[r] || 0) + 1;
            b.textContent = dotText(w.counts[r]);
            b.classList.toggle("done", w.counts[r] >= 5);
            save();
          },
        }, dotText(w.counts[r]));
        return b;
      })
    );
    // 접기: 영어 칸 가리기
    phr.covers.replaceChildren();
    if (!folded) return;
    const rowsWithEn = new Set();
    for (const s of phr.data.strokes) {
      const b = bbox(s);
      if ((enSide === "R") === (b[0] + b[2]) / 2 >= 500) rowsWithEn.add(Math.floor((b[1] + b[3]) / 2 / ROW));
    }
    for (const r of rowsWithEn) {
      if (revealed.has(r) || r >= phr.data.rows) continue;
      const c = h("button", {
        class: "cover",
        style: `top:${r * rowPx + 2}px;height:${rowPx - 4}px;${enSide === "R" ? "left:50%;right:0" : "left:0;right:50%"}`,
        onclick: () => { revealed.add(r); c.remove(); },
      }, "탭해서 보기");
      phr.covers.append(c);
    }
  };
  const ref = new Pad(`${curWeek}|ref`, "ruled", 5);
  const foldBtn = h("button", {
    class: "mini" + (folded ? " on" : ""),
    onclick: () => {
      folded = !folded;
      revealed.clear();
      if (phr.data) phr.onlayout(ROW * phr.scale);
      foldBtn.textContent = folded ? "📖 펼치기" : "📄 접기(영어 가리기)";
      foldBtn.classList.toggle("on", folded);
    },
  }, folded ? "📖 펼치기" : "📄 접기(영어 가리기)");
  return h(
    "section",
    { class: "page left" },
    h("div", { class: "page-head" }, h("h2", null, weekLabel(curWeek)), foldBtn, legacyCount(w) > 0 && h("button", { class: "mini", onclick: () => showLegacy(w) }, "⌨️ 예전 타이핑")),
    h("div", { class: "cols-head" }, h("span", null, names[0]), h("span", null, names[1]), h("span", null, "5번")),
    h("div", { class: "phr-wrap" }, phr.el, dotsCol),
    rowControls(phr),
    h("div", { class: "section-title", id: "ref-title" }, "영상 보고 느낀 점", h("span", { class: "sp" }),
      recWidget({ getId: () => w.refRecId, setId: (id) => (w.refRecId = id), name: () => `영어노트_${weekLabel(curWeek).replace(/\s/g, "")}_소감` })),
    ref.el,
    rowControls(ref)
  );
}

function rightPage() {
  const cls = new Pad(`${curWeek}|cls`, "ruled", 22);
  return h(
    "section",
    { class: "page right" },
    h("div", { class: "page-head" }, h("h2", null, "수업 노트", h("small", null, state.settings.curriculum))),
    cls.el,
    rowControls(cls)
  );
}

function showLegacy(w) {
  const ph = (w.phrases || []).filter((p) => p.ko || p.en);
  modal(
    "예전에 타이핑했던 내용",
    h("p", { class: "ko-line" }, "손글씨 노트로 바꾸기 전에 타이핑한 내용이에요. 지워지지 않고 여기 남아 있어요."),
    ph.length > 0 && [h("b", null, "문장"), h("ul", null, ph.map((p) => h("li", null, `${p.ko}  —  ${p.en}`)))],
    (w.reflections || []).length > 0 && [h("b", null, "소감"), w.reflections.map((r) => h("p", null, r.corrected || r.draft))],
    (w.classes || []).length > 0 && [h("b", null, "수업"), h("ul", null, w.classes.map((c) => h("li", null, `${md(parseYmd(c.date))}: ${c.lines.map((l) => l.en).filter(Boolean).join(" / ")}`)))]
  );
}

/* ================================================================
   ✅ 이번 주 과제
   ================================================================ */
const TASKS = {
  class: {
    title: "수업 (예/복습)",
    steps: [
      ["예습: 모르는 문장·단어·발음 확인"],
      ["예습: 예상 질문 & 답변 생각해 보기"],
      ["수업 후: 못한 표현 영작 → AI 교정 → 5번 말하기", "right"],
      ["강사 피드백(문장·발음) 노트에 적고 5번 말하기", "right"],
      ["강의 영상에서 안 들렸던 부분 확인"],
      ["복습 노트 사진 인증"],
    ],
  },
  easy: {
    title: "Easy English",
    link: "https://www.youtube.com/@easyenglish551/videos",
    steps: [
      ["영상 1번 보기"],
      ["영상 2번 보며 따라 말하기 (쉐도잉)"],
      ["익히고 싶은 단어·문장 노트에 적고 5번 말하기", "left"],
      ["소감 20초 영작 → AI 교정", "reflection"],
      ["5번 이상 말하기 → 녹음 인증", "reflection"],
    ],
  },
  review: {
    title: "일주일 과제 복습",
    steps: [["외운 문장·단어 한글만 보고 영어로 말하기 연습", "review"], ["처음부터 끝까지 한글만 보고 말하기 녹음 인증", "review"]],
  },
};
const PLAN = [
  { dow: 1, tasks: ["class", "ten:a:1"] },
  { dow: 2, tasks: ["easy", "ten:a:2"] },
  { dow: 3, tasks: ["class", "ten:b:1"] },
  { dow: 4, tasks: ["easy", "ten:b:2"] },
  { dow: 5, tasks: ["class", "review"] },
];
function taskDef(code, w) {
  if (!code.startsWith("ten")) return TASKS[code];
  const [, ab, part] = code.split(":");
  return {
    title: `10분 영어 ${w.ten[ab]}-${part} (${part === "1" ? "1~50" : "51~100"})`,
    link: "https://www.youtube.com/@10%EB%B6%84%EC%98%81%EC%96%B4",
    steps: [["해당 구간 한 번 보며 따라 말하기 (같은 내용 3번 반복 중 1번만)"], ["익히고 싶은 문장·단어 노트에 적기", "left"], ["사진 인증"]],
  };
}
function goStep(action) {
  tab = action === "review" ? "review" : "note";
  if (action === "left" || action === "reflection") notePage = "left";
  if (action === "right") notePage = "right";
  render();
  if (action === "reflection") document.getElementById("ref-title")?.scrollIntoView({ block: "center" });
  else scrollTo(0, 0);
}

function viewWeek() {
  const w = getWeek();
  const mon = parseYmd(curWeek);
  const todayStr = ymd(new Date());
  let total = 0, done = 0;
  for (const day of PLAN) day.tasks.forEach((code, ti) => taskDef(code, w).steps.forEach((_, si) => { total++; if (w.tasks[`${day.dow}-${ti}-${si}`]) done++; }));
  const pct = Math.round((done / total) * 100);
  const num = (ab) =>
    h("input", {
      type: "number", class: "num", min: 1, value: w.ten[ab],
      onchange: (e) => { w.ten[ab] = Math.max(1, Number(e.target.value) || 1); if (ab === "a") w.ten.b = w.ten.a + 1; w.tenEdited = true; save(); render(); },
    });
  return h(
    "div",
    null,
    h("div", { class: "info-bar" },
      h("span", null, `수업 ${state.settings.classDays} ${state.settings.classTime} · ${state.settings.curriculum}`),
      h("span", null, "10분 영어 영상 ", num("a"), " , ", num("b")),
      h("div", { class: "progress", title: `${done}/${total}` }, h("div", { style: `width:${pct}%` })),
      h("b", null, `${pct}%`)),
    h(
      "div",
      { class: "days" },
      PLAN.map((day) => {
        const date = addDays(mon, day.dow - 1);
        return h(
          "div",
          { class: "day" + (ymd(date) === todayStr ? " today" : "") },
          h("h3", null, DOW[day.dow], h("small", null, md(date))),
          day.tasks.map((code, ti) => {
            const t = taskDef(code, w);
            const keys = t.steps.map((_, si) => `${day.dow}-${ti}-${si}`);
            const n = keys.filter((k) => w.tasks[k]).length;
            return h(
              "div",
              { class: "task" },
              h("div", { class: "task-title" + (n === keys.length ? " done" : "") },
                (n === keys.length ? "✓ " : "- ") + t.title,
                h("span", { class: "sp" }),
                t.link && h("a", { href: t.link, target: "_blank", rel: "noopener", class: "mini" }, "▶"),
                h("span", { class: "cnt" }, `${n}/${keys.length}`)),
              t.steps.map(([label, action], si) => {
                const k = keys[si];
                return h(
                  "label",
                  { class: "step" + (w.tasks[k] ? " done" : "") },
                  h("input", { type: "checkbox", checked: !!w.tasks[k], onchange: (e) => { w.tasks[k] = e.target.checked; save(); render(); } }),
                  h("span", null, label),
                  action && h("button", { class: "mini go", onclick: (e) => { e.preventDefault(); goStep(action); } }, "열기")
                );
              })
            );
          })
        );
      }),
      h("div", { class: "homework" },
        h("h3", null, "과제 리스트"),
        h("div", null, "- 10분 영어"), h("div", null, "(쉐도잉, 스크립트 외우기)"),
        h("div", null, "- Easy English"), h("div", null, "(영상 2번 쉐도잉, 단어/문장뽑기, 소감 영작 → AI교정 받기 → 녹음)"),
        h("div", null, "- 일주일 과제복습"), h("div", null, "(한글 뜻만 보고 영어 말하기)"))
    ),
    weekRecordings(w),
    h("div", { class: "links" },
      h("a", { class: "btn ghost", href: "https://www.youtube.com/@10%EB%B6%84%EC%98%81%EC%96%B4", target: "_blank", rel: "noopener" }, "▶ 10분 영어"),
      h("a", { class: "btn ghost", href: "https://www.youtube.com/@easyenglish551/videos", target: "_blank", rel: "noopener" }, "▶ Easy English"),
      h("a", { class: "btn ghost", href: "https://chatgpt.com/", target: "_blank", rel: "noopener" }, "ChatGPT (교정)"),
      h("a", { class: "btn ghost", href: "https://luvvoice.com/kr", target: "_blank", rel: "noopener" }, "luvvoice (듣기)"))
  );
}

function weekRecordings(w) {
  const tag = weekLabel(curWeek).replace(/\s/g, "");
  const items = [];
  if (w.refRecId) items.push({ name: "Easy English 소감", getId: () => w.refRecId, setId: (id) => (w.refRecId = id), file: `영어노트_${tag}_소감` });
  for (const r of w.reflections || [])
    if (r.recId) items.push({ name: `예전 소감 녹음 ${md(parseYmd(r.date || curWeek))}`, getId: () => r.recId, setId: (id) => (r.recId = id), file: `영어노트_${tag}_소감` });
  if (w.reviewRec) items.push({ name: "일주일 과제 복습", getId: () => w.reviewRec, setId: (id) => (w.reviewRec = id), file: `영어노트_${tag}_복습` });
  return h(
    "div",
    { class: "recs" },
    h("h3", null, "🎙 이번 주 녹음 (인증용)"),
    items.length
      ? items.map((it) => h("div", { class: "rec-item" }, h("span", { class: "name" }, it.name), recWidget({ getId: it.getId, setId: it.setId, name: () => it.file })))
      : h("div", { class: "empty" }, "노트의 소감 녹음과 복습 녹음이 여기에 모여요. '보내기'로 카톡 등에 바로 보낼 수 있어요.")
  );
}

/* ================================================================
   🔁 복습: 내가 쓴 한글 칸만 보고 → 영어 칸 확인
   ================================================================ */
let rv = null;
const rvOpt = { scope: "week", shuffle: false };

async function buildDeck() {
  const keys = Object.keys(state.weeks).filter((k) => state.weeks[k].hasInk).sort();
  const pick = rvOpt.scope === "week" ? [curWeek] : rvOpt.scope === "two" ? [...new Set([...keys.filter((k) => k < curWeek).slice(-1), curWeek])] : keys;
  const koSide = state.settings.order === "en-ko" ? "R" : "L";
  const deck = [];
  for (const k of pick) {
    const d = await loadInk(`${k}|phr`, 16);
    const rows = new Map();
    for (const s of d.strokes) {
      const b = bbox(s);
      const r = Math.floor((b[1] + b[3]) / 2 / ROW);
      const side = (b[0] + b[2]) / 2 < 500 ? "L" : "R";
      if (!rows.has(r)) rows.set(r, { L: 0, R: 0 });
      rows.get(r)[side]++;
    }
    for (const [r, c] of [...rows].sort((a, b) => a[0] - b[0]))
      if (c.L && c.R) deck.push({ week: k, d, row: r, ko: koSide, en: koSide === "L" ? "R" : "L" });
  }
  if (rvOpt.shuffle) for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck;
}
/** 한 줄의 반쪽을 그림으로 */
function cropCanvas(d, row, side, cssW) {
  const x0 = side === "L" ? 0 : 500;
  const y0 = (row - 0.25) * ROW, y1 = (row + 1.25) * ROW;
  const k = cssW / 500;
  const dpr = Math.min(devicePixelRatio || 1, 3);
  const cv = h("canvas", { class: "crop" });
  cv.width = Math.round(cssW * dpr);
  cv.height = Math.round((y1 - y0) * k * dpr);
  cv.style.width = cssW + "px";
  cv.style.height = (y1 - y0) * k + "px";
  const c = cv.getContext("2d");
  c.setTransform(k * dpr, 0, 0, k * dpr, -x0 * k * dpr, -y0 * k * dpr);
  c.beginPath();
  c.rect(x0, y0, 500, y1 - y0);
  c.clip();
  for (const s of d.strokes) {
    const b = bbox(s);
    if (b[2] < x0 || b[0] > x0 + 500 || b[3] < y0 || b[1] > y1) continue;
    drawStroke(c, s);
  }
  return cv;
}

function viewReview() {
  if (rv) return reviewCard();
  const w = getWeek();
  const chip = (val, label) => h("button", { class: "mini" + (rvOpt.scope === val ? " on" : ""), onclick: () => { rvOpt.scope = val; render(); } }, label);
  const countEl = h("span", null, "…");
  buildDeck().then((deck) => (countEl.textContent = `복습할 줄 ${deck.length}개`));
  return h(
    "div",
    { class: "review-setup" },
    h("h2", null, "🔁 일주일 과제 복습"),
    h("p", { class: "ko-line" }, "노트 왼쪽 쪽에서 한글 칸과 영어 칸을 둘 다 쓴 줄을 한 장씩 보여 줘요. 한글만 보고 영어로 말한 뒤 확인하세요."),
    h("div", { class: "opt-row" }, h("b", null, "범위"), chip("week", weekLabel(curWeek)), chip("two", "지난주까지"), chip("all", "전체"),
      h("button", { class: "mini" + (rvOpt.shuffle ? " on" : ""), onclick: () => { rvOpt.shuffle = !rvOpt.shuffle; render(); } }, (rvOpt.shuffle ? "✓ " : "") + "섞기")),
    h("p", null, countEl),
    h("div", { class: "btns" }, h("button", {
      class: "btn primary",
      onclick: async () => {
        flushInk();
        const deck = await buildDeck();
        if (!deck.length) return toast("한글 칸과 영어 칸을 둘 다 쓴 줄이 없어요");
        rv = { deck, i: 0, shown: false, again: [], ok: 0 };
        render();
      },
    }, "복습 시작")),
    h("p", { class: "ko-line" }, "노트에서 '📄 접기'를 눌러도 영어 칸을 가리고 복습할 수 있어요."),
    h("div", { class: "section-title" }, "복습 녹음 (인증)"),
    recWidget({ getId: () => w.reviewRec, setId: (id) => (w.reviewRec = id), name: () => `영어노트_${weekLabel(curWeek).replace(/\s/g, "")}_복습` })
  );
}
function reviewTop() {
  const w = getWeek();
  return h("div", { class: "flash-top" },
    h("button", { class: "mini", onclick: () => { rv = null; render(); } }, "← 그만"),
    h("b", null, `${Math.min(rv.i + 1, rv.deck.length)} / ${rv.deck.length}`),
    h("span", { class: "sp" }),
    recWidget({ getId: () => w.reviewRec, setId: (id) => (w.reviewRec = id), name: () => `영어노트_${weekLabel(curWeek).replace(/\s/g, "")}_복습` }));
}
function reviewCard() {
  if (rv.i >= rv.deck.length)
    return h("div", { class: "flash" }, reviewTop(),
      h("div", { class: "fcard" }, h("div", { class: "big" }, "끝! 🎉"), h("div", null, `바로 말한 줄 ${rv.ok}개 · 다시 볼 줄 ${rv.again.length}개`),
        recorder.active && h("div", { class: "hint" }, "녹음 중이에요. 다 했으면 '■ 멈추기'를 누르세요.")),
      h("div", { class: "flash-btns" },
        h("button", { class: "btn ghost", onclick: () => { rv = null; render(); } }, "처음으로"),
        h("button", { class: "btn primary", disabled: !rv.again.length, onclick: () => { rv = { deck: rv.again, i: 0, shown: false, again: [], ok: 0 }; render(); } }, "다시 볼 것만")));
  const it = rv.deck[rv.i];
  const cw = Math.min(560, innerWidth - 60);
  const next = (ok) => {
    if (ok) { rv.ok++; const w = getWeek(it.week); w.counts[it.row] = Math.min(5, (w.counts[it.row] || 0) + 1); save(); }
    else rv.again.push(it);
    rv.i++;
    rv.shown = false;
    render();
  };
  return h("div", { class: "flash" }, reviewTop(),
    h("div", { class: "fcard", onclick: () => { if (!rv.shown) { rv.shown = true; render(); } } },
      h("div", { class: "src" }, `${weekLabel(it.week)} · ${it.row + 1}번째 줄`),
      cropCanvas(it.d, it.row, it.ko, cw),
      rv.shown ? h("div", { class: "en-crop" }, cropCanvas(it.d, it.row, it.en, cw)) : h("div", { class: "hint" }, "영어로 소리 내어 말한 뒤 탭해서 확인")),
    rv.shown
      ? h("div", { class: "flash-btns" }, h("button", { class: "btn ghost", onclick: () => next(false) }, "다시 볼래요"), h("button", { class: "btn primary", onclick: () => next(true) }, "말했어요 ✓"))
      : h("div", { class: "flash-btns" }, h("button", { class: "btn ghost", onclick: () => next(false) }, "모르겠어요"), h("button", { class: "btn primary", onclick: () => { rv.shown = true; render(); } }, "영어 보기")));
}

/* ================================================================
   ⚙️ 설정
   ================================================================ */
function viewSettings() {
  const s = state.settings;
  const text = (k, label) => h("div", { class: "field" }, h("label", null, label), h("input", { type: "text", value: s[k], oninput: (e) => { s[k] = e.target.value; save(); } }));
  const check = (k, label) => h("label", { class: "field check" }, h("input", { type: "checkbox", checked: !!s[k], onchange: (e) => { s[k] = e.target.checked; save(); } }), h("span", null, label));
  return h(
    "div",
    { class: "settings" },
    h("div", { class: "box" },
      h("h3", null, "✒️ 펜"),
      check("fingerDraw", "손가락으로도 쓰기 (끄면 펜으로만 써지고 손바닥·손가락은 무시해요)"),
      check("penTaps", "애플펜슬·S펜 끝으로 같은 자리를 빠르게 톡톡 두 번 = 펜↔지우개 (기본은 꺼져 있어요)"),
      check("fingerTaps", "손가락으로 두 번 톡톡 = 펜↔지우개, 두 손가락 톡 = 되돌리기 (손바닥이 닿으면 잘못 바뀔 수 있어요)"),
      h("p", null, "• 애플펜슬의 '펜 두 번 탭'은 웹 앱에는 신호가 오지 않아서 쓸 수 없어요. 지우개는 위 막대의 🧽 지우개 버튼을 눌러 쓰고, 다시 ✒️ 펜을 누르면 돌아와요."),
      h("p", null, "• 갤럭시탭 S펜은 옆 버튼을 누른 채로 쓰면 그동안만 지우개가 돼요."),
      h("p", null, "• 지우개는 닿은 부분만 지워요. 지우개를 고르면 '획 전체'로 바꿀 수도 있어요. 잘못 지웠으면 ↶ 되돌리기.")),
    h("div", { class: "box" },
      h("h3", null, "📒 노트"),
      h("div", { class: "field" }, h("label", null, "접은 칸 이름"),
        h("select", { onchange: (e) => { s.order = e.target.value; save(); } },
          h("option", { value: "ko-en", selected: s.order === "ko-en" }, "왼쪽 한글 뜻 | 오른쪽 English"),
          h("option", { value: "en-ko", selected: s.order === "en-ko" }, "왼쪽 English | 오른쪽 한글 뜻"))),
      text("classDays", "수업 요일"),
      text("classTime", "수업 시간"),
      text("curriculum", "커리큘럼"),
      h("div", { class: "field" }, h("label", null, "10분 영어 첫 영상"), h("input", { type: "number", min: 1, value: s.tenStart, oninput: (e) => { s.tenStart = Number(e.target.value) || 1; save(); } }))),
    h("div", { class: "box" },
      h("h3", null, "💾 백업 · 기기 옮기기 (아이패드 → 갤럭시탭)"),
      h("p", null, "노트는 이 기기에만 저장돼요. 가끔 '백업 파일 저장'을 해 두고, 새 기기에서 이 앱을 열어 '불러오기'로 옮기세요. 손글씨는 그대로 옮겨지고 화면 크기에 맞게 늘거나 줄어요. (녹음은 백업에 들어가지 않아요)"),
      h("div", { class: "btns" },
        h("button", { class: "btn", onclick: exportBackup }, "백업 파일 저장"),
        h("button", { class: "btn ghost", onclick: importBackup }, "불러오기"))),
    h("div", { class: "box" },
      h("h3", null, "노트 쓰는 법"),
      h("p", null, "• 두 쪽이 한 주예요. 왼쪽 쪽은 반 접은 칸(한글 뜻 | English)과 영상 소감, 오른쪽 쪽은 수업 노트예요."),
      h("p", null, "• 줄이 모자라면 칸 아래 '+ 1줄', '+ 5줄'. 남으면 '− 1줄'."),
      h("p", null, "• 줄 옆 ○○○○○ 는 소리 내어 말한 횟수예요. 말할 때마다 눌러요."),
      h("p", null, "• 손가락으로는 화면을 위아래로 움직여요."))
  );
}
async function exportBackup() {
  saveNow();
  flushInk();
  await new Promise((r) => setTimeout(r, 300));
  const ink = await db.all("ink").catch(() => []);
  const data = { app: "english-note", version: 2, exported: new Date().toISOString(), weeks: state.weeks, settings: state.settings, pen: state.pen, ink };
  download(new Blob([JSON.stringify(data)], { type: "application/json" }), `영어노트_백업_${ymd(new Date())}.json`);
}
function importBackup() {
  const input = h("input", { type: "file", accept: "application/json,.json", style: "display:none" });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== "english-note" || !data.weeks) throw new Error("영어 노트 백업 파일이 아니에요");
      if (!confirm("지금 이 기기의 노트를 백업 파일 내용으로 바꿀까요?")) return;
      state.weeks = data.weeks;
      state.settings = { ...defaults().settings, ...(data.settings || {}) };
      if (data.pen) state.pen = { ...defaults().pen, ...data.pen };
      await db.clear("ink");
      for (const r of data.ink || []) await db.put("ink", r);
      inkMap.clear();
      undoStack.length = redoStack.length = 0;
      saveNow();
      render();
      toast("불러왔어요");
    } catch (e) {
      alert("불러오지 못했어요: " + e.message);
    }
  });
  document.body.append(input);
  input.click();
}

/* ================================================================
   시작
   ================================================================ */
lastDrawTool = state.pen.tool === "eraser" ? "pen" : state.pen.tool;
render();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { scope: "./" }).catch(() => {});
