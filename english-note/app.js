// 영어 과제 노트 — 노트 두 쪽이 한 주
//  왼쪽 쪽: 반 접어서 한글 | 영어 (외우고 싶은 문장), 아래에 영상 소감 영작 → AI 교정
//  오른쪽 쪽: 수업한 날짜별로 수업에서 고친 문장·발음·못한 말
//  + 이번 주 과제 체크(월~금), 금요일 복습(한글만 보고 영어로), 녹음 인증

const STORE_KEY = "english-note-v1";
const MODEL = "claude-opus-5-5";
const $app = document.getElementById("app");

/* ================================================================
   저장 (이 기기의 브라우저에만)
   ================================================================ */
const defaults = () => ({
  apiKey: "",
  weeks: {}, // "YYYY-MM-DD"(그 주 월요일) → 주 노트
  settings: {
    rate: 0.9,
    voice: "",
    order: "ko-en", // 노트 접은 칸 순서: 왼쪽 한글 | 오른쪽 영어
    tenStart: 1, // 10분 영어 첫 영상 번호
    classDays: "월·수·금",
    classTime: "오후 11시",
    curriculum: "Momentum A",
  },
  sampleLoaded: false,
});

let state = load();
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    const d = defaults();
    const s = { ...d, ...saved, settings: { ...d.settings, ...(saved.settings || {}) } };
    // 아무것도 안 적은 주는 정리
    for (const [k, w] of Object.entries(s.weeks)) if (!hasContent(w) && !w.tenEdited) delete s.weeks[k];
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
    toast("저장 공간이 부족해요. 설정에서 백업한 뒤 오래된 녹음을 지워 주세요.");
  }
}
addEventListener("pagehide", saveNow);
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && saveNow());

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);

function hasContent(w) {
  return !!(
    w.phrases?.some((p) => p.ko || p.en) ||
    w.reflections?.length ||
    w.classes?.length ||
    Object.values(w.tasks || {}).some(Boolean) ||
    w.reviewRec
  );
}

/* ================================================================
   날짜
   ================================================================ */
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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
function weekLabel(key) {
  const m = parseYmd(key);
  return `${m.getMonth() + 1}월 ${ORD[Math.ceil(m.getDate() / 7) - 1]}째주`;
}
function weekRange(key) {
  const m = parseYmd(key);
  return `${md(m)} – ${md(addDays(m, 4))}`;
}
const todayKey = () => ymd(mondayOf(new Date()));
/** "8월 셋째주" → 그 주 월요일 키 (가까운 해로) */
function keyFromLabel(text) {
  const m = /(\d{1,2})\s*월\s*(첫|둘|셋|넷|다섯)\s*째?\s*주/.exec(text || "");
  if (!m) return null;
  const month = Number(m[1]);
  const ord = ORD.indexOf(m[2]) + 1;
  for (const y of [new Date().getFullYear(), new Date().getFullYear() - 1]) {
    const first = new Date(y, month - 1, 1);
    const firstMon = addDays(first, (8 - first.getDay()) % 7);
    const mon = addDays(firstMon, (ord - 1) * 7);
    if (mon.getMonth() !== month - 1) continue;
    if (mon - new Date() > 60 * 864e5) continue; // 너무 먼 미래면 작년
    return ymd(mon);
  }
  return null;
}
/** "8/19" → 가까운 해의 날짜 */
function dateFromMD(text) {
  const m = /(\d{1,2})\s*[/.월]\s*(\d{1,2})/.exec(text || "");
  if (!m) return null;
  const now = new Date();
  let d = new Date(now.getFullYear(), Number(m[1]) - 1, Number(m[2]));
  if (d - now > 60 * 864e5) d = new Date(now.getFullYear() - 1, Number(m[1]) - 1, Number(m[2]));
  return d;
}

/* ================================================================
   주 노트
   ================================================================ */
let curWeek = todayKey();

function getWeek(key = curWeek) {
  if (!state.weeks[key]) state.weeks[key] = newWeek(key);
  const w = state.weeks[key];
  w.phrases ||= [];
  w.reflections ||= [];
  w.classes ||= [];
  w.tasks ||= {};
  return w;
}
function newWeek(key) {
  const prev = Object.keys(state.weeks).filter((k) => k < key && state.weeks[k].ten).sort().at(-1);
  const a = prev ? state.weeks[prev].ten.b + 1 : Number(state.settings.tenStart) || 1;
  return { ten: { a, b: a + 1 }, phrases: [], reflections: [], classes: [], tasks: {} };
}
const KINDS = {
  fix: "문장 교정",
  say: "못한 말",
  pron: "발음",
  note: "메모",
};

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
      else if (k.startsWith("data-") || k === "lang" || k === "for") el.setAttribute(k, v);
      else if (k in el) el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
let toastTimer = null;
function toast(msg, ms = 2600) {
  document.querySelector(".toast")?.remove();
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
function autoGrow(el) {
  const fit = () => {
    el.style.height = "auto";
    el.style.height = el.scrollHeight + 2 + "px";
  };
  el.addEventListener("input", fit);
  requestAnimationFrame(fit);
  return el;
}
const dotText = (n) => "●".repeat(Math.min(n || 0, 5)) + "○".repeat(5 - Math.min(n || 0, 5));
function dots(item) {
  const b = h(
    "button",
    {
      class: "dots" + ((item.count || 0) >= 5 ? " done" : ""),
      title: "소리 내어 말할 때마다 눌러요 (5번)",
      onclick: () => {
        item.count = (item.count || 0) >= 5 ? 0 : (item.count || 0) + 1;
        b.textContent = dotText(item.count);
        b.classList.toggle("done", item.count >= 5);
        if (item.count === 5) toast("5번 말하기 완료! 👏", 1400);
        save();
      },
    },
    dotText(item.count)
  );
  return b;
}
function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  fallbackCopy(text);
  return Promise.resolve();
}
function fallbackCopy(text) {
  const ta = h("textarea", { value: text, style: "position:fixed;opacity:0" });
  document.body.append(ta);
  ta.select();
  try { document.execCommand("copy"); } catch {}
  ta.remove();
}
function download(blob, name) {
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* ================================================================
   읽어주기 (영어 음성)
   ================================================================ */
function englishVoices() {
  return (window.speechSynthesis?.getVoices() || []).filter((v) => /^en[-_]/i.test(v.lang));
}
function speak(text) {
  if (!text?.trim()) return toast("읽을 영어 문장이 없어요");
  if (!window.speechSynthesis) return toast("이 브라우저는 읽어주기를 지원하지 않아요");
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  u.rate = Number(state.settings.rate) || 0.9;
  const voices = englishVoices();
  const v = voices.find((x) => x.name === state.settings.voice) || voices.find((x) => x.lang === "en-US") || voices[0];
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}
window.speechSynthesis?.addEventListener?.("voiceschanged", () => tab === "settings" && render());

/* ================================================================
   녹음 (IndexedDB에 저장)
   ================================================================ */
const idb = (() => {
  let p;
  const open = () =>
    (p ||= new Promise((res, rej) => {
      const r = indexedDB.open("english-note", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("rec", { keyPath: "id" });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  const run = async (mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction("rec", mode);
      const req = fn(t.objectStore("rec"));
      t.oncomplete = () => res(req?.result);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    put: (o) => run("readwrite", (s) => s.put(o)),
    get: (id) => run("readonly", (s) => s.get(id)),
    del: (id) => run("readwrite", (s) => s.delete(id)),
  };
})();

const fmt = (s) => `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`;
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
  const secs = (Date.now() - recorder.started) / 1000;
  bar.replaceChildren(
    h("span", null, `● 녹음 중 ${fmt(secs)}`),
    h("button", { class: "pill", style: "border-color:#fff", onclick: () => recorder.stop() }, "■ 멈추기")
  );
}
async function shareRec(rec, name) {
  const ext = rec.mime?.includes("mp4") ? "m4a" : "webm";
  const file = new File([rec.blob], `${name}.${ext}`, { type: rec.mime || rec.blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
    } catch {}
  } else download(file, file.name);
}
/** 녹음 칸: getId/setId로 어느 녹음인지 정함 */
function recWidget({ getId, setId, name }) {
  const wrap = h("span", { class: "rec" });
  let url = null;
  async function draw() {
    const id = getId();
    const rec = id ? await idb.get(id).catch(() => null) : null;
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
        await idb.put({ id, blob, mime: blob.type, created: Date.now(), name: name() });
        if (old) idb.del(old).catch(() => {});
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
   Claude (AI 교정)
   ================================================================ */
/** 키: 이 앱에 넣은 키, 없으면 같은 사이트의 English Talk 앱에 넣은 키 */
function apiKey() {
  if (state.apiKey) return state.apiKey;
  try {
    return JSON.parse(localStorage.getItem("english-talk-v1") || "{}").apiKey || "";
  } catch {
    return "";
  }
}
let Anthropic = null;
let client = null;
let clientKey = "";
class FriendlyError extends Error {}
async function getClient() {
  const key = apiKey();
  if (!key) throw new FriendlyError("설정에서 Claude API 키를 넣어 주세요. 키가 없으면 'ChatGPT로' 버튼을 쓰면 돼요.");
  if (!Anthropic) Anthropic = (await import("./vendor/anthropic-sdk.mjs")).default;
  if (!client || clientKey !== key) {
    // 개인용 앱: 사용자가 직접 넣은 키로 브라우저에서 바로 호출합니다.
    client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true });
    clientKey = key;
  }
  return client;
}
function explainError(err) {
  if (err instanceof FriendlyError) return err.message;
  if (Anthropic) {
    if (err instanceof Anthropic.AuthenticationError) return "API 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.";
    if (err instanceof Anthropic.PermissionDeniedError) return "이 API 키로는 쓸 수 없는 기능이에요.";
    if (err instanceof Anthropic.RateLimitError) return "요청이 너무 많아요. 잠시 후 다시 해 주세요.";
    if (err instanceof Anthropic.BadRequestError) return "요청에 문제가 있어요: " + err.message;
    if (err instanceof Anthropic.APIConnectionError) return "인터넷 연결을 확인해 주세요.";
    if (err instanceof Anthropic.APIError) return "서버 오류가 났어요. 다시 해 주세요. (" + err.message + ")";
  }
  return "문제가 생겼어요: " + (err?.message || err);
}

const TUTOR = `You help a Korean adult learn spoken English (around A2-B1 level).
They keep a weekly study notebook: Korean meaning on one side and English on the other for sentences they want to memorize,
short English reflections written after watching YouTube lessons (Easy English, 10-minute English),
and notes from 1:1 online classes (curriculum: Momentum A).
Write natural, everyday spoken American English that is easy to memorize and say aloud.
Keep the learner's meaning and voice; do not add new ideas.
Explanations ("why", "tip") are short, friendly Korean. Korean translations are natural spoken Korean (해요체).`;

async function ask({ content, schema, effort = "low", maxTokens = 8000 }) {
  const c = await getClient();
  const res = await c.beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system: TUTOR,
    messages: [{ role: "user", content }],
    output_config: { effort, format: { type: "json_schema", schema } },
    // 안전 분류기가 거절하면 서버가 다른 모델로 이어서 답하게 합니다.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  });
  if (res.stop_reason === "refusal") throw new FriendlyError("이 내용에는 답할 수 없다고 해요. 다른 말로 다시 해 보세요.");
  if (res.stop_reason === "max_tokens") throw new FriendlyError("답이 너무 길어서 잘렸어요. 조금 나눠서 다시 해 주세요.");
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  try {
    return JSON.parse(text);
  } catch {
    throw new FriendlyError("답을 읽지 못했어요. 다시 해 주세요.");
  }
}
async function withBusy(msg, fn) {
  const ov = h("div", { class: "overlay" }, h("div", { class: "busy" }, h("div", { class: "spin" }), msg));
  document.body.append(ov);
  try {
    return await fn();
  } catch (e) {
    console.error(e);
    alert(explainError(e));
  } finally {
    ov.remove();
  }
}
const obj = (props) => ({ type: "object", additionalProperties: false, required: Object.keys(props), properties: props });
const S = { type: "string" };
const arr = (items) => ({ type: "array", items });

const REFLECTION_SCHEMA = obj({
  corrected: S,
  ko: S,
  changes: arr(obj({ before: S, after: S, why: S })),
});
const POLISH_SCHEMA = obj({ items: arr(obj({ before: S, en: S, ko: S, tip: S })) });
const FILL_SCHEMA = obj({ rows: arr(obj({ id: S, ko: S, en: S })) });
const PHOTO_SCHEMA = obj({
  week_title: S,
  phrases: arr(obj({ ko: S, en: S })),
  reflection: S,
  classes: arr(obj({ date: S, lines: arr(obj({ en: S, ko: S })) })),
});

async function correctReflection(r) {
  if (!r.draft?.trim()) return toast("먼저 '내가 쓴 글'을 적어 주세요");
  const data = await withBusy("AI가 교정하는 중…", () =>
    ask({
      content:
        `Correct this short reflection I wrote after watching an English video. I will say it aloud (about 20 seconds) and record it, ` +
        `so keep it about the same length and easy to say. If some parts are in Korean, put them into English. ` +
        `In "changes", list each fix (my words → your words) with a short Korean reason; leave it empty if nothing needed fixing. ` +
        `"ko" is the Korean meaning of the corrected text.\n\nVideo: ${r.video || "(not given)"}\n\nMy reflection:\n${r.draft}`,
      schema: REFLECTION_SCHEMA,
    })
  );
  if (!data) return;
  Object.assign(r, { corrected: data.corrected, ko: data.ko, changes: data.changes });
  save();
  render();
}
function chatgptReflection(r) {
  if (!r.draft?.trim()) return toast("먼저 '내가 쓴 글'을 적어 주세요");
  const prompt =
    `아래는 영어 영상을 보고 쓴 20초 정도 분량의 소감이에요. 뜻은 그대로 두고, 외워서 말하기 좋은 자연스러운 회화체 영어로 고쳐 주세요.\n` +
    `1) 고친 글 2) 한국어 뜻 3) 고친 부분과 이유(한국어로 짧게)\n\n${r.draft}`;
  copyText(prompt);
  window.open("https://chatgpt.com/", "_blank");
  toast("질문을 복사했어요. ChatGPT에 붙여 넣고, 고친 글을 '교정된 글' 칸에 넣으세요", 4500);
}
async function polishClassLines(c, text) {
  if (!text.trim()) return toast("수업 때 하고 싶었던 말을 적어 주세요");
  const data = await withBusy("AI가 문장을 만드는 중…", () =>
    ask({
      content:
        `In my English class I wanted to say these things but couldn't (one per line; Korean, English, or a mix). ` +
        `For each line give the natural English sentence I should have said. "before" is my line exactly as written, ` +
        `"ko" is the Korean meaning, "tip" is a very short Korean tip (key expression or grammar point).\n\n${text}`,
      schema: POLISH_SCHEMA,
    })
  );
  if (!data) return false;
  for (const it of data.items) c.lines.push({ id: uid(), kind: "say", before: it.before, en: it.en, ko: it.ko, tip: it.tip, count: 0 });
  save();
  render();
  return true;
}
async function fillBlanks(w) {
  const rows = [];
  for (const p of w.phrases) if (!!p.ko.trim() !== !!p.en.trim()) rows.push({ id: p.id, ko: p.ko, en: p.en });
  for (const c of w.classes) for (const l of c.lines) if (l.en.trim() && !l.ko?.trim()) rows.push({ id: l.id, ko: "", en: l.en });
  if (!rows.length) return toast("채울 빈칸이 없어요 (한쪽만 적힌 줄을 채워요)");
  const data = await withBusy(`빈칸 ${rows.length}개 채우는 중…`, () =>
    ask({
      content:
        `Each row has Korean ("ko") or English ("en") and the other side is empty. Fill in the empty side only, ` +
        `with a natural spoken expression; keep the given side exactly as it is. Return every row with its id.\n\n` +
        JSON.stringify(rows),
      schema: FILL_SCHEMA,
    })
  );
  if (!data) return;
  const byId = new Map(data.rows.map((r) => [r.id, r]));
  for (const p of w.phrases) {
    const r = byId.get(p.id);
    if (r) { if (!p.ko.trim()) p.ko = r.ko; if (!p.en.trim()) p.en = r.en; }
  }
  for (const c of w.classes) for (const l of c.lines) { const r = byId.get(l.id); if (r && !l.ko?.trim()) l.ko = r.ko; }
  save();
  render();
  toast("빈칸을 채웠어요. 노트와 다르면 고쳐 주세요");
}

/* ---------- 노트 사진 → 앱으로 옮기기 ---------- */
async function imageToJpeg(file, max = 1600) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const cv = h("canvas", { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
  cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", 0.85).split(",")[1];
}
function pickPhoto() {
  const input = h("input", { type: "file", accept: "image/*", style: "display:none" });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    if (!apiKey()) return alert("사진 읽기는 Claude API 키가 있어야 해요. 설정에서 넣어 주세요.");
    const data = await withBusy("노트 사진을 읽는 중… (30초쯤)", async () =>
      ask({
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: await imageToJpeg(file) } },
          {
            type: "text",
            text:
              `This is a photo of my handwritten English study notebook. Transcribe it.\n` +
              `- A title like "8월 셋째주" → week_title (empty if none).\n` +
              `- Rows with Korean on one side and English on the other (the page is folded in half) → phrases. ` +
              `Copy what I wrote; only fix obvious misreadings of handwriting, do not rewrite.\n` +
              `- An English paragraph (my reflection after a video) → reflection (empty if none). If it is cut off at the edge of the photo, transcribe what is visible and end with "…".\n` +
              `- A date like "8/19" followed by English lines (class notes) → classes, with date as written ("8/19") and ko left empty unless I wrote Korean.\n` +
              `Leave out anything not handwritten by me (printed labels like "Date.").`,
          },
        ],
        schema: PHOTO_SCHEMA,
        effort: "medium",
        maxTokens: 12000,
      })
    );
    if (data) previewPhoto(data);
  });
  document.body.append(input);
  input.click();
}
function previewPhoto(d) {
  const found = keyFromLabel(d.week_title);
  let target = found || curWeek;
  const sel = h(
    "select",
    { onchange: (e) => (target = e.target.value), style: "font-size:1rem;padding:.3rem;border-radius:8px" },
    found && h("option", { value: found }, `${weekLabel(found)} (사진 제목)`),
    found !== curWeek && h("option", { value: curWeek }, `${weekLabel(curWeek)} (지금 보는 주)`)
  );
  const ov = modal(
    "사진에서 읽은 내용",
    h("p", null, "문장은 고른 주에, 수업 노트는 적힌 날짜의 주에 들어가요."),
    h("div", { class: "field" }, h("label", null, "문장·소감 넣을 주"), sel),
    d.phrases.length > 0 && h("b", null, `외울 문장 ${d.phrases.length}개`),
    h("ul", null, d.phrases.map((p) => h("li", null, `${p.ko}  —  ${p.en}`))),
    d.reflection && [h("b", null, "소감"), h("p", null, d.reflection)],
    d.classes.length > 0 && [
      h("b", null, `수업 노트 ${d.classes.length}개`),
      h("ul", null, d.classes.map((c) => h("li", null, `${c.date}: ${c.lines.map((l) => l.en).join(" / ")}`))),
    ],
    h(
      "div",
      { class: "btns" },
      h("button", { class: "btn ghost", onclick: () => ov.remove() }, "취소"),
      h(
        "button",
        {
          class: "btn primary",
          onclick: () => {
            applyImported(d, target);
            ov.remove();
          },
        },
        "노트에 넣기"
      )
    )
  );
}
function applyImported(d, targetKey) {
  const w = getWeek(targetKey);
  for (const p of d.phrases) w.phrases.push({ id: uid(), ko: p.ko, en: p.en, count: 0 });
  if (d.reflection?.trim())
    w.reflections.push({ id: uid(), date: ymd(addDays(parseYmd(targetKey), 1)), video: "", draft: "", corrected: d.reflection, ko: "", changes: [], count: 0 });
  for (const c of d.classes) {
    const date = dateFromMD(c.date) || parseYmd(targetKey);
    const cw = getWeek(ymd(mondayOf(date)));
    let entry = cw.classes.find((x) => x.date === ymd(date));
    if (!entry) cw.classes.push((entry = { id: uid(), date: ymd(date), lines: [] }));
    for (const l of c.lines) entry.lines.push({ id: uid(), kind: "fix", before: "", en: l.en, ko: l.ko, tip: "", count: 0 });
  }
  curWeek = targetKey;
  tab = "note";
  saveNow();
  render();
  toast("노트에 넣었어요. 잘못 읽은 글자는 바로 고쳐 주세요");
}

/* ================================================================
   화면 상태
   ================================================================ */
let tab = "note"; // note | week | review | settings
let notePage = "left"; // 좁은 화면에서 보이는 쪽
let folded = false; // 영어 칸 가리기 (반 접기)
const revealed = new Set();
const wideMQ = matchMedia("(min-width: 900px)");
wideMQ.addEventListener?.("change", () => tab === "note" && render());

function render() {
  const y = scrollY;
  $app.replaceChildren(header(), h("div", { class: "body" }, tab === "note" ? viewNote() : tab === "week" ? viewWeek() : tab === "review" ? viewReview() : viewSettings()));
  scrollTo(0, y);
}

function header() {
  const go = (n) => {
    curWeek = ymd(addDays(parseYmd(curWeek), 7 * n));
    revealed.clear();
    rv = null;
    render();
  };
  const isNow = curWeek === todayKey();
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
      !isNow && h("button", { class: "pill", onclick: () => { curWeek = todayKey(); rv = null; render(); } }, "이번 주")
    ),
    h(
      "nav",
      { class: "tabs" },
      [["note", "📒 노트"], ["week", "✅ 과제"], ["review", "🔁 복습"], ["settings", "⚙️"]].map(([k, t]) =>
        h("button", { class: "tab" + (tab === k ? " on" : ""), style: k === "settings" ? "flex:0 0 3rem" : "", onclick: () => { tab = k; render(); scrollTo(0, 0); } }, t)
      )
    )
  );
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
      keys.map((k) => {
        const w = state.weeks[k];
        const info = w ? `문장 ${w.phrases?.length || 0} · 소감 ${w.reflections?.length || 0} · 수업 ${w.classes?.length || 0}` : "";
        return h(
          "button",
          { class: k === curWeek ? "on" : "", onclick: () => { curWeek = k; rv = null; ov.remove(); render(); } },
          h("span", null, `${weekLabel(k)}  `, h("small", { style: "color:#999" }, weekRange(k))),
          h("small", { style: "color:#999" }, k === todayKey() ? "이번 주" : info)
        );
      })
    )
  );
}

/* ================================================================
   📒 노트 (두 쪽 = 한 주)
   ================================================================ */
function viewNote() {
  const w = getWeek();
  if (wideMQ.matches) return h("div", { class: "spread" }, leftPage(w), h("div", { class: "spiral" }), rightPage(w));
  const page = notePage === "left" ? leftPage(w) : rightPage(w);
  let x0 = null, y0 = null;
  page.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  page.addEventListener("touchend", (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 90 && Math.abs(dy) < 50) {
      const next = dx < 0 ? "right" : "left";
      if (next !== notePage) { notePage = next; render(); scrollTo(0, 0); }
    }
  });
  return h(
    "div",
    null,
    h(
      "div",
      { class: "page-switch" },
      h("button", { class: "tab" + (notePage === "left" ? " on" : ""), onclick: () => { notePage = "left"; render(); } }, "왼쪽 쪽 · 문장/소감"),
      h("button", { class: "tab" + (notePage === "right" ? " on" : ""), onclick: () => { notePage = "right"; render(); } }, "오른쪽 쪽 · 수업")
    ),
    page
  );
}

function rowRemover(row, isEmpty, remove) {
  return () =>
    setTimeout(() => {
      if (row.contains(document.activeElement)) return;
      if (isEmpty()) { remove(); save(); render(); }
    }, 120);
}

function leftPage(w) {
  const order = state.settings.order === "en-ko" ? ["en", "ko"] : ["ko", "en"];
  const names = { ko: "한글 뜻", en: "English" };
  const rows = w.phrases.map((p, i) => phraseRow(w, p, i, order));
  const empty = !w.phrases.length && !w.reflections.length;
  return h(
    "section",
    { class: "page left" },
    h(
      "div",
      { class: "page-head" },
      h("h2", null, weekLabel(curWeek)),
      h("button", { class: "mini" + (folded ? " on" : ""), onclick: () => { folded = !folded; revealed.clear(); render(); } }, folded ? "📖 펼치기" : "📄 접기(영어 가리기)"),
      h("button", { class: "mini", onclick: () => fillBlanks(w) }, "✨ 빈칸 채우기"),
      h("button", { class: "mini", onclick: pickPhoto }, "📷 노트 사진")
    ),
    empty && !state.sampleLoaded && Object.keys(state.weeks).length <= 1 &&
      h("div", { class: "empty" }, "처음이라면: ", h("button", { class: "mini", onclick: loadSample }, "보내 준 8월 노트 넣어 보기"), " 또는 아래 '+ 줄 추가'로 시작하세요."),
    h("div", { class: "cols-head" }, order.map((k) => h("span", null, names[k])), h("span", null, "")),
    rows,
    h("button", { class: "add-row", onclick: () => addPhrase(w) }, "+ 줄 추가"),
    h(
      "div",
      { class: "section-title" },
      "영상 보고 느낀 점 (영작 → 교정)",
      h("span", { class: "sp" }),
      h("button", { class: "mini", onclick: () => addReflection(w) }, "+ 소감 쓰기")
    ),
    w.reflections.length ? w.reflections.map((r) => reflectionCard(w, r)) : h("div", { class: "empty" }, "Easy English 영상을 보고 20초쯤 느낀 점을 영어로 적어 보세요.")
  );
}

function phraseRow(w, p, i, order) {
  const row = h("div", { class: "prow", "data-id": p.id });
  const remove = rowRemover(row, () => !p.ko.trim() && !p.en.trim(), () => w.phrases.splice(w.phrases.indexOf(p), 1));
  const input = (field) =>
    autoGrow(h("textarea", {
      rows: 1,
      value: p[field] || "",
      placeholder: field === "en" ? "English" : "한글 뜻",
      lang: field === "en" ? "en" : "ko",
      autocomplete: "off",
      autocapitalize: field === "en" ? "sentences" : "off",
      spellcheck: field === "en",
      enterKeyHint: "next",
      oninput: (e) => { p[field] = e.target.value; save(); },
      onblur: remove,
      onkeydown: (e) => {
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        const inputs = [...row.querySelectorAll("textarea")];
        const idx = inputs.indexOf(e.target);
        if (idx < inputs.length - 1) return inputs[idx + 1].focus();
        const next = row.nextElementSibling?.querySelector?.("textarea");
        if (next && row.nextElementSibling.classList.contains("prow")) next.focus();
        else addPhrase(w);
      },
    }));
  const cell = (field) => {
    if (field === "en" && folded && !revealed.has(p.id) && p.en)
      return h("div", { class: "cell en" }, h("button", { class: "cover", onclick: () => { revealed.add(p.id); render(); speak(p.en); } }, "탭해서 보기"));
    return h("div", { class: "cell " + field }, input(field));
  };
  row.append(...order.map(cell), h("div", { class: "acts" }, h("button", { class: "icon", title: "듣기", onclick: () => speak(p.en) }, "🔊"), dots(p)));
  return row;
}
function addPhrase(w) {
  const p = { id: uid(), ko: "", en: "", count: 0 };
  w.phrases.push(p);
  save();
  render();
  document.querySelector(`[data-id="${p.id}"] textarea`)?.focus();
}

function addReflection(w) {
  const today = new Date();
  const mon = parseYmd(curWeek);
  const inWeek = today >= mon && today < addDays(mon, 7);
  const r = { id: uid(), date: ymd(inWeek ? today : addDays(mon, 1)), video: "", draft: "", corrected: "", ko: "", changes: [], count: 0 };
  w.reflections.push(r);
  save();
  render();
  document.querySelector(`[data-rid="${r.id}"] textarea`)?.focus();
}

function reflectionCard(w, r) {
  const d = parseYmd(r.date || curWeek);
  return h(
    "div",
    { class: "card", "data-rid": r.id },
    h(
      "div",
      { class: "card-head" },
      h("input", { type: "date", value: r.date || "", onchange: (e) => { r.date = e.target.value; save(); } }),
      h("input", { type: "text", class: "grow", value: r.video || "", placeholder: "영상 제목 또는 링크", oninput: (e) => { r.video = e.target.value; save(); } }),
      /^https?:\/\//.test(r.video || "") && h("a", { href: r.video, target: "_blank", rel: "noopener", class: "mini" }, "▶ 영상"),
      h("button", {
        class: "icon",
        title: "소감 지우기",
        onclick: () => {
          if (!confirm("이 소감을 지울까요?")) return;
          if (r.recId) idb.del(r.recId).catch(() => {});
          w.reflections.splice(w.reflections.indexOf(r), 1);
          save();
          render();
        },
      }, "🗑")
    ),
    h("label", { class: "lbl" }, "내가 쓴 글 (초안, 한국어가 섞여도 괜찮아요)"),
    autoGrow(h("textarea", { class: "plain", lang: "en", value: r.draft || "", placeholder: "I watched a video about …", oninput: (e) => { r.draft = e.target.value; save(); } })),
    h(
      "div",
      { class: "btns" },
      h("button", { class: "btn primary", onclick: () => correctReflection(r) }, "✨ AI 교정"),
      h("button", { class: "btn ghost", onclick: () => chatgptReflection(r) }, "ChatGPT로")
    ),
    r.changes?.length > 0 &&
      h("ul", { class: "changes" }, r.changes.map((c) => h("li", null, h("s", null, c.before), " → ", h("b", null, c.after), h("span", { class: "why" }, c.why)))),
    h("label", { class: "lbl" }, "교정된 글 (노트에 적는 글 · 5번 이상 말하고 녹음)"),
    autoGrow(h("textarea", { class: "ruled", lang: "en", value: r.corrected || "", placeholder: "교정 받은 글", oninput: (e) => { r.corrected = e.target.value; save(); } })),
    r.ko && h("div", { class: "ko-line" }, r.ko),
    h(
      "div",
      { class: "btns" },
      h("button", { class: "btn ghost", onclick: () => speak(r.corrected) }, "🔊 듣기"),
      dots(r),
      recWidget({
        getId: () => r.recId,
        setId: (id) => (r.recId = id),
        name: () => `영어노트_${md(d).replace("/", "")}_EasyEnglish_소감`,
      })
    )
  );
}

function classDateDefault(w) {
  const today = new Date();
  const mon = parseYmd(curWeek);
  if (today >= mon && today < addDays(mon, 7)) return ymd(today);
  const used = new Set(w.classes.map((c) => c.date));
  for (const off of [0, 2, 4]) { const d = ymd(addDays(mon, off)); if (!used.has(d)) return d; }
  return ymd(mon);
}

function rightPage(w) {
  const classes = [...w.classes].sort((a, b) => a.date.localeCompare(b.date));
  return h(
    "section",
    { class: "page right" },
    h(
      "div",
      { class: "page-head" },
      h("h2", null, "수업 노트", h("small", null, state.settings.curriculum)),
      h("button", { class: "mini", onclick: () => fillBlanks(w) }, "✨ 뜻 채우기"),
      h("button", {
        class: "mini on",
        onclick: () => {
          const c = { id: uid(), date: classDateDefault(w), lines: [] };
          w.classes.push(c);
          c.lines.push(newLine());
          save();
          render();
          document.querySelector(`[data-cid="${c.id}"] textarea.en`)?.focus();
        },
      }, "+ 수업 추가")
    ),
    classes.length
      ? classes.map((c) => classEntry(w, c))
      : h("div", { class: "empty" }, `수업한 날(${state.settings.classDays})마다 '+ 수업 추가'를 누르고, 강사님이 고쳐 준 문장·발음과 하고 싶었는데 못한 말을 적어요.`)
  );
}
const newLine = (kind = "fix") => ({ id: uid(), kind, before: "", en: "", ko: "", tip: "", count: 0 });

function classEntry(w, c) {
  const d = parseYmd(c.date);
  const box = h("textarea", { class: "plain", placeholder: "예) 리허설 때문에 정신없었어요\nI was so busy because rehearsal", rows: 3 });
  return h(
    "div",
    { class: "class", "data-cid": c.id },
    h(
      "div",
      { class: "class-head" },
      h("span", { class: "date" }, `${md(d)} (${DOW[d.getDay()]})`),
      h("input", {
        type: "date",
        value: c.date,
        onchange: (e) => {
          if (!e.target.value) return;
          c.date = e.target.value;
          const key = ymd(mondayOf(parseYmd(c.date)));
          if (key !== curWeek) { // 다른 주로 옮김
            w.classes.splice(w.classes.indexOf(c), 1);
            getWeek(key).classes.push(c);
            toast(`${weekLabel(key)}로 옮겼어요`);
          }
          save();
          render();
        },
      }),
      h("span", { class: "sp" }),
      h("button", {
        class: "icon",
        title: "이 수업 지우기",
        onclick: () => {
          if (c.lines.some((l) => l.en || l.ko) && !confirm("이 날 수업 노트를 지울까요?")) return;
          w.classes.splice(w.classes.indexOf(c), 1);
          save();
          render();
        },
      }, "🗑")
    ),
    c.lines.map((l) => lineRow(c, l)),
    h("button", { class: "add-row", onclick: () => { const l = newLine(); c.lines.push(l); save(); render(); document.querySelector(`[data-lid="${l.id}"] textarea.en`)?.focus(); } }, "+ 줄 추가"),
    h(
      "details",
      { class: "ai-box" },
      h("summary", null, "💬 수업 때 못한 말 → 영작 → AI 교정"),
      h("p", { class: "ko-line" }, "말하고 싶었는데 못한 말을 한 줄에 하나씩 (한국어나 서툰 영어로) 적으면, 자연스러운 영어 문장으로 노트에 넣어 줘요."),
      autoGrow(box),
      h("div", { class: "btns" }, h("button", { class: "btn primary", onclick: async () => { if (await polishClassLines(c, box.value)) box.value = ""; } }, "✨ 문장 만들기"))
    )
  );
}

function lineRow(c, l) {
  const row = h("div", { class: "lrow", "data-lid": l.id });
  const remove = rowRemover(row, () => !l.en.trim() && !l.ko?.trim() && !l.before?.trim(), () => c.lines.splice(c.lines.indexOf(l), 1));
  const kinds = Object.keys(KINDS);
  const field = (name, ph, lang) =>
    autoGrow(h("textarea", {
      rows: 1,
      class: name,
      value: l[name] || "",
      placeholder: ph,
      lang,
      autocomplete: "off",
      spellcheck: lang === "en",
      oninput: (e) => { l[name] = e.target.value; save(); },
      onblur: remove,
      onkeydown: (e) => {
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        const nl = newLine(l.kind);
        c.lines.splice(c.lines.indexOf(l) + 1, 0, nl);
        save();
        render();
        document.querySelector(`[data-lid="${nl.id}"] textarea.en`)?.focus();
      },
    }));
  const showBefore = l.before || (!l.en && !l.ko); // 새 줄이거나 틀린 문장을 적었을 때만
  const coveredEn = folded && !revealed.has(l.id) && l.en;
  row.append(
    h("button", {
      class: "kind k-" + l.kind,
      title: "눌러서 종류 바꾸기",
      onclick: () => { l.kind = kinds[(kinds.indexOf(l.kind) + 1) % kinds.length]; save(); render(); },
    }, KINDS[l.kind]),
    h(
      "div",
      { class: "main" },
      showBefore && field("before", l.kind === "say" ? "하고 싶었던 말 (선택)" : "내가 한 말 (틀린 문장, 선택)", "en"),
      coveredEn
        ? h("button", { class: "cover", style: "margin:.2rem 0", onclick: () => { revealed.add(l.id); render(); speak(l.en); } }, "탭해서 보기")
        : field("en", l.kind === "pron" ? "발음 고친 단어/문장" : "바른 문장", "en"),
      field("ko", "한글 뜻", "ko"),
      l.tip && h("div", { class: "tip" }, "💡 " + l.tip)
    ),
    h("div", { class: "acts" }, h("button", { class: "icon", title: "듣기", onclick: () => speak(l.en) }, "🔊"), dots(l))
  );
  return row;
}

/* ================================================================
   ✅ 이번 주 과제 (Jun's Plan)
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
      ["5번 이상 말하기 → 녹음 인증", "left"],
    ],
  },
  review: {
    title: "일주일 과제 복습",
    steps: [
      ["외운 문장·단어 한글만 보고 영어로 말하기 연습", "review"],
      ["처음부터 끝까지 한글만 보고 말하기 녹음 인증", "review"],
    ],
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
    steps: [["해당 구간 한 번 보며 따라 말하기 (영상은 같은 내용 3번 반복, 1번만)"], ["익히고 싶은 문장·단어 노트에 적기", "left"], ["사진 인증"]],
  };
}
function goStep(action, w) {
  if (action === "left" || action === "right") { tab = "note"; notePage = action; render(); scrollTo(0, 0); }
  else if (action === "reflection") { tab = "note"; notePage = "left"; addReflection(w); }
  else if (action === "review") { tab = "review"; render(); scrollTo(0, 0); }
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
      type: "number",
      class: "num",
      min: 1,
      value: w.ten[ab],
      onchange: (e) => {
        w.ten[ab] = Math.max(1, Number(e.target.value) || 1);
        if (ab === "a") w.ten.b = w.ten.a + 1;
        w.tenEdited = true;
        save();
        render();
      },
    });
  return h(
    "div",
    null,
    h(
      "div",
      { class: "info-bar" },
      h("span", null, `수업 ${state.settings.classDays} ${state.settings.classTime} · ${state.settings.curriculum}`),
      h("span", null, "10분 영어 영상 ", num("a"), " , ", num("b")),
      h("div", { class: "progress", title: `${done}/${total}` }, h("div", { style: `width:${pct}%` })),
      h("b", null, `${pct}%`)
    ),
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
              h(
                "div",
                { class: "task-title" + (n === keys.length ? " done" : "") },
                (n === keys.length ? "✓ " : "- ") + t.title,
                h("span", { class: "sp" }),
                t.link && h("a", { href: t.link, target: "_blank", rel: "noopener", class: "mini" }, "▶"),
                h("span", { class: "cnt" }, `${n}/${keys.length}`)
              ),
              t.steps.map(([label, action], si) => {
                const k = keys[si];
                return h(
                  "label",
                  { class: "step" + (w.tasks[k] ? " done" : "") },
                  h("input", { type: "checkbox", checked: !!w.tasks[k], onchange: (e) => { w.tasks[k] = e.target.checked; save(); render(); } }),
                  h("span", null, label),
                  action && h("button", { class: "mini go", onclick: (e) => { e.preventDefault(); goStep(action, w); } }, "열기")
                );
              })
            );
          })
        );
      }),
      h(
        "div",
        { class: "homework" },
        h("h3", null, "과제 리스트"),
        h("div", null, "- 10분 영어"),
        h("div", null, "(쉐도잉, 스크립트 외우기)"),
        h("div", null, "- Easy English"),
        h("div", null, "(영상 2번 쉐도잉, 단어/문장뽑기, 소감 영작 → AI교정 받기 → 녹음)"),
        h("div", null, "- 일주일 과제복습"),
        h("div", null, "(한글 뜻만 보고 영어 말하기)")
      )
    ),
    weekRecordings(w),
    h(
      "div",
      { class: "links" },
      h("a", { class: "btn ghost", href: "https://www.youtube.com/@10%EB%B6%84%EC%98%81%EC%96%B4", target: "_blank", rel: "noopener" }, "▶ 10분 영어"),
      h("a", { class: "btn ghost", href: "https://www.youtube.com/@easyenglish551/videos", target: "_blank", rel: "noopener" }, "▶ Easy English"),
      h("a", { class: "btn ghost", href: "https://chatgpt.com/", target: "_blank", rel: "noopener" }, "ChatGPT"),
      h("a", { class: "btn ghost", href: "https://luvvoice.com/kr", target: "_blank", rel: "noopener" }, "luvvoice")
    )
  );
}

function weekRecordings(w) {
  const items = [];
  for (const r of w.reflections)
    if (r.recId) {
      const d = parseYmd(r.date || curWeek);
      items.push({ name: `${md(d)} Easy English 소감${r.video && !/^https?:/.test(r.video) ? " · " + r.video : ""}`, getId: () => r.recId, setId: (id) => (r.recId = id), file: `영어노트_${md(d).replace("/", "")}_EasyEnglish_소감` });
    }
  if (w.reviewRec)
    items.push({ name: "일주일 과제 복습", getId: () => w.reviewRec, setId: (id) => (w.reviewRec = id), file: `영어노트_${weekLabel(curWeek).replace(/\s/g, "")}_복습` });
  return h(
    "div",
    { class: "recs" },
    h("h3", null, "🎙 이번 주 녹음 (인증용)"),
    items.length
      ? items.map((it) => h("div", { class: "rec-item" }, h("span", { class: "name" }, it.name), recWidget({ getId: it.getId, setId: it.setId, name: () => it.file })))
      : h("div", { class: "empty" }, "소감 녹음과 금요일 복습 녹음이 여기에 모여요. '보내기'로 카톡 등에 바로 보낼 수 있어요.")
  );
}

/* ================================================================
   🔁 복습 (한글만 보고 영어로 말하기)
   ================================================================ */
let rv = null; // 진행 중인 복습
const rvOpt = { scope: "week", phrases: true, classes: true, reflections: false, shuffle: false, mode: "card" };

function buildDeck() {
  const keys = Object.keys(state.weeks).sort();
  const pick =
    rvOpt.scope === "week" ? [curWeek] :
    rvOpt.scope === "two" ? keys.filter((k) => k <= curWeek).slice(-2).concat(keys.includes(curWeek) ? [] : [curWeek]) :
    keys;
  const deck = [];
  for (const k of [...new Set(pick)]) {
    const w = state.weeks[k];
    if (!w) continue;
    const lbl = weekLabel(k);
    if (rvOpt.phrases) for (const p of w.phrases || []) if (p.en.trim() && p.ko.trim()) deck.push({ ko: p.ko, en: p.en, src: `${lbl} · 문장`, ref: p, id: p.id });
    if (rvOpt.classes)
      for (const c of w.classes || []) for (const l of c.lines) if (l.en.trim() && l.ko?.trim()) deck.push({ ko: l.ko, en: l.en, src: `${md(parseYmd(c.date))} 수업 · ${KINDS[l.kind]}`, ref: l, id: l.id });
    if (rvOpt.reflections) for (const r of w.reflections || []) if (r.corrected?.trim() && r.ko?.trim()) deck.push({ ko: r.ko, en: r.corrected, src: `${lbl} · 소감`, ref: r, id: r.id });
  }
  if (rvOpt.shuffle) for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck;
}

function viewReview() {
  if (rv) return rvOpt.mode === "list" ? reviewList() : reviewCard();
  const chip = (key, val, label) =>
    h("button", { class: "mini" + (rvOpt[key] === val ? " on" : ""), onclick: () => { rvOpt[key] = val; render(); } }, label);
  const tog = (key, label) => h("button", { class: "mini" + (rvOpt[key] ? " on" : ""), onclick: () => { rvOpt[key] = !rvOpt[key]; render(); } }, (rvOpt[key] ? "✓ " : "") + label);
  const deck = buildDeck();
  const w = getWeek();
  let missing = 0;
  if (rvOpt.scope === "week") missing = w.phrases.filter((p) => p.en.trim() && !p.ko.trim()).length + w.classes.reduce((n, c) => n + c.lines.filter((l) => l.en.trim() && !l.ko?.trim()).length, 0);
  return h(
    "div",
    { class: "review-setup" },
    h("h2", null, "🔁 일주일 과제 복습"),
    h("p", { class: "ko-line" }, "한글 뜻만 보고 영어가 나오게 말해 보세요. 처음부터 끝까지 녹음하면 인증이 돼요."),
    h("div", { class: "opt-row" }, h("b", null, "범위"), chip("scope", "week", weekLabel(curWeek)), chip("scope", "two", "최근 2주"), chip("scope", "all", "전체")),
    h("div", { class: "opt-row" }, h("b", null, "넣을 것"), tog("phrases", "외운 문장"), tog("classes", "수업 노트"), tog("reflections", "소감")),
    h("div", { class: "opt-row" }, h("b", null, "방식"), chip("mode", "card", "한 장씩 카드"), chip("mode", "list", "접은 노트 목록"), tog("shuffle", "섞기")),
    h("p", null, `복습할 문장 ${deck.length}개`, missing ? ` · 한글 뜻이 없는 ${missing}줄은 빠져요 (노트에서 '✨ 빈칸 채우기')` : ""),
    h("div", { class: "btns" }, h("button", { class: "btn primary", disabled: !deck.length, onclick: () => { rv = { deck, i: 0, shown: false, again: [], ok: 0 }; render(); } }, "복습 시작")),
    h("div", { class: "section-title" }, "복습 녹음 (인증)"),
    recWidget({ getId: () => w.reviewRec, setId: (id) => (w.reviewRec = id), name: () => `영어노트_${weekLabel(curWeek).replace(/\s/g, "")}_복습` })
  );
}

function reviewTop() {
  const w = getWeek();
  return h(
    "div",
    { class: "flash-top" },
    h("button", { class: "mini", onclick: () => { rv = null; render(); } }, "← 그만"),
    rvOpt.mode === "card" && h("b", null, `${Math.min(rv.i + 1, rv.deck.length)} / ${rv.deck.length}`),
    h("span", { class: "sp" }),
    recWidget({ getId: () => w.reviewRec, setId: (id) => (w.reviewRec = id), name: () => `영어노트_${weekLabel(curWeek).replace(/\s/g, "")}_복습` })
  );
}

function reviewCard() {
  if (rv.i >= rv.deck.length) {
    return h(
      "div",
      { class: "flash" },
      reviewTop(),
      h(
        "div",
        { class: "fcard" },
        h("div", { class: "ko" }, "끝! 🎉"),
        h("div", null, `바로 말한 문장 ${rv.ok}개 · 다시 볼 문장 ${rv.again.length}개`),
        recorder.active && h("div", { class: "hint" }, "녹음 중이에요. 다 했으면 '■ 멈추기'를 누르세요.")
      ),
      h(
        "div",
        { class: "flash-btns" },
        h("button", { class: "btn ghost", onclick: () => { rv = null; render(); } }, "처음으로"),
        h("button", { class: "btn primary", disabled: !rv.again.length, onclick: () => { rv = { deck: rv.again, i: 0, shown: false, again: [], ok: 0 }; render(); } }, "다시 볼 것만")
      )
    );
  }
  const it = rv.deck[rv.i];
  const next = (ok) => {
    if (ok) { rv.ok++; it.ref.count = Math.min(5, (it.ref.count || 0) + 1); save(); }
    else rv.again.push(it);
    rv.i++;
    rv.shown = false;
    render();
  };
  return h(
    "div",
    { class: "flash" },
    reviewTop(),
    h(
      "div",
      { class: "fcard", onclick: () => { if (!rv.shown) { rv.shown = true; render(); speak(it.en); } } },
      h("div", { class: "src" }, it.src),
      h("div", { class: "ko" }, it.ko),
      rv.shown ? [h("div", { class: "en" }, it.en), h("button", { class: "btn ghost", onclick: (e) => { e.stopPropagation(); speak(it.en); } }, "🔊 다시 듣기")] : h("div", { class: "hint" }, "영어로 소리 내어 말한 뒤 탭해서 확인")
    ),
    rv.shown
      ? h("div", { class: "flash-btns" }, h("button", { class: "btn ghost", onclick: () => next(false) }, "다시 볼래요"), h("button", { class: "btn primary", onclick: () => next(true) }, "말했어요 ✓"))
      : h("div", { class: "flash-btns" }, h("button", { class: "btn ghost", onclick: () => next(false) }, "모르겠어요"), h("button", { class: "btn primary", onclick: () => { rv.shown = true; render(); speak(it.en); } }, "영어 보기"))
  );
}

function reviewList() {
  return h(
    "div",
    { class: "flash list-review" },
    reviewTop(),
    h("p", { class: "ko-line" }, "노트를 반 접은 것처럼 영어가 가려져 있어요. 말해 본 뒤 탭해서 확인하세요."),
    h("div", { class: "page" },
      rv.deck.map((it) =>
        h(
          "div",
          { class: "prow" },
          h("div", { class: "cell ko" }, h("div", { class: "txt" }, it.ko)),
          h("div", { class: "cell en" }, revealed.has("rv" + it.id) ? h("div", { class: "txt", style: "font-family:var(--hand);font-size:1.3rem" }, it.en) : h("button", { class: "cover", onclick: () => { revealed.add("rv" + it.id); render(); speak(it.en); } }, "탭해서 보기")),
          h("div", { class: "acts" }, h("button", { class: "icon", onclick: () => speak(it.en) }, "🔊"), dots(it.ref))
        )
      )
    )
  );
}

/* ================================================================
   ⚙️ 설정
   ================================================================ */
function viewSettings() {
  const s = state.settings;
  let key = state.apiKey;
  const sharedKey = !state.apiKey && apiKey();
  const voices = englishVoices();
  const text = (k, label) => h("div", { class: "field" }, h("label", null, label), h("input", { type: "text", value: s[k], oninput: (e) => { s[k] = e.target.value; save(); } }));
  return h(
    "div",
    { class: "settings" },
    h(
      "div",
      { class: "box" },
      h("h3", null, "✨ AI 교정 (Claude API 키)"),
      h("p", null, "소감 교정, 못한 말 영작, 빈칸 채우기, 노트 사진 읽기에 써요. 키는 이 기기의 브라우저에만 저장되고 Anthropic API로만 보내져요. 쓴 만큼 API 요금이 나가요."),
      h("p", null, "키가 없어도 앱은 다 쓸 수 있어요. 교정은 'ChatGPT로' 버튼으로 하면 돼요."),
      sharedKey && h("p", null, "✓ 지금은 같은 사이트의 English Talk 앱에 넣은 키를 같이 쓰고 있어요."),
      h(
        "div",
        { class: "field" },
        h("input", { type: "password", value: state.apiKey, placeholder: "sk-ant-…", autocomplete: "off", oninput: (e) => (key = e.target.value.trim()) }),
        h("button", { class: "btn primary", onclick: () => { state.apiKey = key; client = null; saveNow(); toast("저장했어요"); render(); } }, "저장")
      ),
      h("p", null, "키 만들기: console.anthropic.com → API Keys")
    ),
    h(
      "div",
      { class: "box" },
      h("h3", null, "🔊 읽어주기"),
      h(
        "div",
        { class: "field" },
        h("label", null, "목소리"),
        h("select", { onchange: (e) => { s.voice = e.target.value; save(); } }, h("option", { value: "" }, "기본 (미국 영어)"), voices.map((v) => h("option", { value: v.name, selected: v.name === s.voice }, `${v.name} (${v.lang})`)))
      ),
      h(
        "div",
        { class: "field" },
        h("label", null, `속도 ${Number(s.rate).toFixed(2)}`),
        h("input", { type: "range", min: 0.5, max: 1.3, step: 0.05, value: s.rate, style: "flex:1", oninput: (e) => { s.rate = Number(e.target.value); e.target.previousSibling.textContent = `속도 ${s.rate.toFixed(2)}`; save(); } }),
        h("button", { class: "btn ghost", onclick: () => speak("I lost track of time.") }, "들어보기")
      )
    ),
    h(
      "div",
      { class: "box" },
      h("h3", null, "📒 노트"),
      h(
        "div",
        { class: "field" },
        h("label", null, "접은 칸 순서"),
        h("select", { onchange: (e) => { s.order = e.target.value; save(); } },
          h("option", { value: "ko-en", selected: s.order === "ko-en" }, "왼쪽 한글 | 오른쪽 영어"),
          h("option", { value: "en-ko", selected: s.order === "en-ko" }, "왼쪽 영어 | 오른쪽 한글"))
      ),
      text("classDays", "수업 요일"),
      text("classTime", "수업 시간"),
      text("curriculum", "커리큘럼"),
      h("div", { class: "field" }, h("label", null, "10분 영어 첫 영상"), h("input", { type: "number", min: 1, value: s.tenStart, oninput: (e) => { s.tenStart = Number(e.target.value) || 1; save(); } }))
    ),
    h(
      "div",
      { class: "box" },
      h("h3", null, "💾 백업 · 기기 옮기기"),
      h("p", null, "노트는 이 기기의 브라우저에만 있어요. 가끔 백업 파일을 저장해 두고, 새 기기에서는 '불러오기'로 옮기세요. (녹음 파일은 백업에 들어가지 않아요. 녹음은 '보내기'로 따로 저장하세요.)"),
      h(
        "div",
        { class: "btns" },
        h("button", { class: "btn", onclick: exportBackup }, "백업 파일 저장"),
        h("button", { class: "btn ghost", onclick: importBackup }, "불러오기"),
        !state.sampleLoaded && h("button", { class: "btn ghost", onclick: loadSample }, "보내 준 8월 노트 넣기")
      )
    ),
    h(
      "div",
      { class: "box" },
      h("h3", null, "노트 쓰는 법"),
      h("p", null, "• 두 쪽이 한 주예요. 왼쪽 쪽은 반 접어서 한글 | 영어로 외우고 싶은 문장, 그 아래에 영상 소감(영작 → AI 교정)."),
      h("p", null, "• 오른쪽 쪽은 수업한 날짜마다 강사님이 고쳐 준 문장·발음, 못한 말을 적어요."),
      h("p", null, "• ●○○○○ 은 소리 내어 말한 횟수예요. 말할 때마다 눌러서 5번 채우기."),
      h("p", null, "• 금요일엔 '🔁 복습'에서 한글만 보고 영어로 말하고 녹음해서 인증해요."),
      h("p", null, "• 줄의 글자를 다 지우면 그 줄은 없어져요.")
    )
  );
}
function exportBackup() {
  saveNow();
  const data = { app: "english-note", version: 1, exported: new Date().toISOString(), weeks: state.weeks, settings: state.settings };
  download(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }), `영어노트_백업_${ymd(new Date())}.json`);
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
   보내 준 사진의 8월 노트 (처음 시작용)
   ================================================================ */
function loadSample() {
  const P = (pairs) => pairs.map(([ko, en]) => ({ id: uid(), ko, en, count: 0 }));
  const L = (lines) => lines.map((en) => ({ ...newLine("fix"), en }));
  const w3 = getWeek("2026-08-17");
  w3.phrases.push(
    ...P([
      ["요즘 뭐에 관심 있어요?", "What are you into lately?"],
      ["골프는 어때요?", "How's golf?"],
      ["아직 초보예요", "I'm still a beginner."],
      ["누구 기다려요?", "Who are you waiting for?"],
      ["어디서 만날까요?", "Where should we meet?"],
      ["거기 뭐 있어요?", "What's there?"],
      ["오늘 나갔다 오셨어요?", "Did you go out today?"],
      ["부러워요", "I'm jealous."],
      ["얼마 동안 했어요?", "How long were you on it?"],
      ["엄청요", "Totally."],
      ["그런데 계속 미뤘어요", "But I kept putting it off."],
      ["그냥 멍때리는 중이에요", "I'm just spacing out."],
      ["시간 가는 줄 몰랐어요", "I lost track of time."],
      ["밤을 꼬박 새웠어요", "I stayed up all night."],
      ["자신이 없어요", "I don't feel confident."],
      ["그 말이 필요했어요", "I needed to hear that."],
    ])
  );
  w3.reflections.push({
    id: uid(), date: "2026-08-18", video: "", draft: "", ko: "", changes: [], count: 0,
    corrected: "I haven't studied English for four days, so listening to English feels a bit awkward now.\nBut I'm trying hard, and I keep …",
  });
  w3.classes.push({ id: uid(), date: "2026-08-19", lines: L(["I just got home.", "It was a busy day.", "I had a rehearsal."]) });
  const w4 = getWeek("2026-08-24");
  w4.phrases.push(
    ...P([
      ["나 좀 우울해요", "I'm feeling down."],
      ["그런 거 같아요", "I think so."],
      ["그것도 중요하죠", "That matters too."],
      ["억울해요", "It's not fair."],
      ["말해도 될까요?", "Is it okay to say something?"],
      ["화장실 가야 돼요", "I need to use the restroom."],
      ["저기 벤치에 있을게요", "I'll be on that bench over there."],
      ["금방 올게요", "I'll be right back."],
      ["아닌 거 같아요", "I don't think so."],
    ])
  );
  w4.classes.push({
    id: uid(), date: "2026-08-24",
    lines: L(["The piece for this week's performance is a must-know for bassoon players.", "I was nervous at today's rehearsal.", "I want to be Sam and Jack.", "We will have a performance on Friday."]),
  });
  state.sampleLoaded = true;
  curWeek = "2026-08-17";
  tab = "note";
  saveNow();
  render();
  toast("8월 셋째·넷째 주 노트를 넣었어요. ▶로 넷째 주도 보세요", 3500);
}

/* ================================================================
   시작
   ================================================================ */
render();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { scope: "./" }).catch(() => {});
