// English Talk — 영어 회화 연습
// 레벨 테스트 → 수준에 맞춘 영어 대화 → 틀린 문장 교정 → 문장 노트로 복습
import Anthropic from "./vendor/anthropic-sdk.mjs";

const MODEL = "claude-opus-5-5";
const STORE_KEY = "english-talk-v1";
const TEST_QUESTIONS = 5;
const HISTORY_LIMIT = 40; // 대화가 길어지면 최근 메시지만 보냄

/* ================================================================
   저장소
   ================================================================ */
const defaults = () => ({
  apiKey: "",
  level: null, // { cefr, summary, date }
  test: [], // 레벨 테스트 메시지
  chat: [], // 대화 메시지
  scenario: "free",
  notes: [], // { id, original, corrected, explanation, created, learned }
  settings: { rate: 0.9, autoSpeak: true, autoSend: false, voice: "" },
});

let state = load();
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    const d = defaults();
    return { ...d, ...saved, settings: { ...d.settings, ...(saved.settings || {}) } };
  } catch {
    return defaults();
  }
}
function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

/* ================================================================
   대화 상황
   ================================================================ */
const SCENARIOS = {
  free: { ko: "자유 대화", en: "Free talk. Chat about the learner's daily life, interests and plans. You choose easy, friendly topics and follow what the learner wants to talk about." },
  daily: { ko: "오늘 하루 이야기", en: "Talk about the learner's day today: what they did, ate, felt, and plans for later." },
  cafe: { ko: "카페 주문", en: "Role-play: you are a barista at a coffee shop and the learner is a customer ordering. Stay in role." },
  travel: { ko: "여행 (공항·호텔)", en: "Role-play travel situations: airport check-in, immigration, hotel check-in, asking for directions. You play the staff or local person. Stay in role." },
  restaurant: { ko: "식당", en: "Role-play: you are a server at a restaurant; the learner orders food, asks about the menu, and pays." },
  shopping: { ko: "쇼핑", en: "Role-play: you are a store clerk; the learner looks for items, asks about sizes and prices, and returns something." },
  work: { ko: "회사·업무", en: "Talk about work: the learner's job, coworkers, meetings, and small talk with a colleague. You play a friendly coworker." },
  interview: { ko: "영어 면접", en: "Role-play a job interview. You are the interviewer; ask common interview questions one at a time." },
  friend: { ko: "외국인 친구 사귀기", en: "Role-play meeting a new friend from abroad: introductions, hobbies, food, Korea, weekend plans." },
};

const LEVEL_GUIDE = {
  A1: "Use very simple, common words and the present tense. Sentences of 8 words or fewer. Ask yes/no or either/or questions (e.g., 'Do you like coffee or tea?'). Speak slowly and clearly.",
  A2: "Use everyday words, simple present/past/future. Short sentences (about 12 words). Ask simple what/where/when questions. Avoid idioms.",
  B1: "Use everyday vocabulary with some common phrasal verbs. Ask why/how questions to get longer answers. Medium-length sentences.",
  B2: "Talk naturally at normal speed. Use common idioms and phrasal verbs occasionally. Ask for opinions and reasons.",
  C1: "Talk like a native speaker: natural idioms, nuance, abstract topics, and follow-up questions that challenge the learner's ideas.",
  C2: "Talk like an educated native speaker, with rich vocabulary, nuance, humor and debate.",
};

const LEVEL_KO = {
  A1: "입문 — 아주 쉬운 단어와 짧은 문장으로 대화합니다.",
  A2: "초급 — 일상 단어와 간단한 문장으로 대화합니다.",
  B1: "중급 — 일상 주제를 조금 길게, 이유를 묻는 질문도 합니다.",
  B2: "중상급 — 자연스러운 속도와 표현으로 의견을 나눕니다.",
  C1: "고급 — 원어민처럼 자연스러운 표현과 깊은 주제로 대화합니다.",
  C2: "최상급 — 원어민 수준의 풍부한 표현으로 대화합니다.",
};

/* ================================================================
   Claude 호출
   ================================================================ */
let client = null;
function getClient() {
  if (!client || client.apiKey !== state.apiKey) {
    // 개인용 앱: 사용자가 직접 넣은 키로 브라우저에서 바로 호출합니다.
    client = new Anthropic({ apiKey: state.apiKey, dangerouslyAllowBrowser: true });
  }
  return client;
}

class FriendlyError extends Error {}

function explainError(err) {
  if (err instanceof FriendlyError) return err.message;
  if (err instanceof Anthropic.AuthenticationError) return "API 키가 올바르지 않습니다. 설정에서 키를 확인해 주세요.";
  if (err instanceof Anthropic.PermissionDeniedError) return "이 API 키로는 사용할 수 없는 기능입니다. 키 권한을 확인해 주세요.";
  if (err instanceof Anthropic.RateLimitError) return "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";
  if (err instanceof Anthropic.BadRequestError) return "요청에 문제가 있습니다: " + err.message;
  if (err instanceof Anthropic.APIConnectionError) return "인터넷 연결을 확인해 주세요.";
  if (err instanceof Anthropic.APIError) return "서버 오류가 났습니다. 다시 시도해 주세요. (" + err.message + ")";
  return "문제가 생겼습니다: " + (err?.message || err);
}

/** 한 번 요청하고 텍스트(또는 JSON)를 돌려줍니다. */
async function ask({ system, messages, schema, effort = "low", maxTokens = 4000 }) {
  const params = {
    model: MODEL,
    max_tokens: maxTokens,
    system,
    messages,
    output_config: { effort },
    // 안전 분류기가 거절하면 서버가 알아서 다른 모델로 이어서 답하게 합니다.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  };
  if (schema) params.output_config.format = { type: "json_schema", schema };

  const res = await getClient().beta.messages.create(params);
  if (res.stop_reason === "refusal") {
    throw new FriendlyError("이 문장에는 답할 수 없다고 합니다. 다른 말로 다시 해 보세요.");
  }
  const text = res.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  if (res.stop_reason === "max_tokens") {
    throw new FriendlyError("답이 너무 길어서 잘렸습니다. 다시 시도해 주세요.");
  }
  if (!schema) return { text: text.trim() };
  try {
    return { text, data: JSON.parse(text) };
  } catch {
    throw new FriendlyError("답을 읽지 못했습니다. 다시 시도해 주세요.");
  }
}

const TEST_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["finished", "level", "summary", "reply"],
  properties: {
    finished: { type: "boolean" },
    level: { type: "string", enum: ["", "A1", "A2", "B1", "B2", "C1", "C2"] },
    summary: { type: "string" },
    reply: { type: "string" },
  },
};

const CHAT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["corrections", "reply"],
  properties: {
    corrections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["original", "corrected", "explanation"],
        properties: {
          original: { type: "string" },
          corrected: { type: "string" },
          explanation: { type: "string" },
        },
      },
    },
    reply: { type: "string" },
  },
};

const TEST_SYSTEM = `You are a friendly English placement interviewer talking with a Korean adult learner. Speak only English.

Run a short spoken placement test:
- Ask ONE question per message, ${TEST_QUESTIONS} questions in total.
- Start very easy (name, job, hobbies) with simple words. Then get harder step by step: describe a past experience, give an opinion with reasons, answer a hypothetical ("What would you do if...?").
- Adapt: if the answers are very weak, keep the next question simple. If they are strong, move up faster.
- If the learner says they don't understand, rephrase the same question more simply. That does not count as a new question.
- Do NOT correct mistakes during the test. Just react briefly and warmly ("Nice!", "I see.") and ask the next question.
- Keep each message to 1-2 short sentences.

The learner speaks through speech recognition, so ignore punctuation, capitalization and obvious mis-hearings. Judge grammar accuracy, vocabulary range, sentence length and complexity, and how much they can say.
Lines in [square brackets] come from the app, not from the learner.

While the test is running: finished=false, level="", summary="".
When the learner has answered ${TEST_QUESTIONS} questions: finished=true, level = their CEFR level (A1-C2; be realistic, not generous), summary = 2-3 sentences in simple English describing their strengths and what to practice, reply = a short, warm closing line.`;

function chatSystem() {
  const cefr = state.level?.cefr || "A2";
  const scenario = SCENARIOS[state.scenario] || SCENARIOS.free;
  return `You are a friendly English conversation partner for a Korean adult learner. Their level is CEFR ${cefr}.
Placement notes: ${state.level?.summary || "none"}

Today's situation: ${scenario.en}

How to talk:
- Speak ONLY English. Never write Korean, even if the learner uses Korean. (The app has its own translate button.)
- Match the level: ${LEVEL_GUIDE[cefr]}
- Keep it like a real conversation: 1-3 sentences per reply, and usually end with a question that keeps the learner talking.
- If the learner is stuck (very short answers, "I don't know", long pauses written as "uh", "um"), make it easier: give two choices or an example answer they can copy.
- If the learner asks what a word means, explain it in simple English with an example.

Corrections (put them in "corrections", NOT in "reply"):
- The learner speaks through speech recognition. Ignore punctuation, capitalization, filler words (uh, um), repeated words from hesitation, and obvious mis-hearings. Never correct those.
- For each sentence that is grammatically wrong or clearly unnatural, add one item: original = the learner's sentence (lightly cleaned up), corrected = the natural version that stays as close to their words as possible, explanation = one short reason in simple English that a ${cefr} learner understands.
- If the learner used Korean words or asked "how do I say ...", put the natural English sentence in "corrected" and explain briefly.
- ${["A1", "A2"].includes(cefr) ? "Only correct mistakes that matter (wrong tense, missing verb, wrong word, word order). Skip tiny ones like a/the if the meaning is clear." : "Also flag word choices that sound unnatural to a native speaker."}
- If everything was fine, use an empty array.
- In "reply", do not talk about the mistakes. Just continue the conversation naturally (it's fine to reuse the correct form in your reply).

Lines in [square brackets] come from the app, not from the learner.`;
}

/** 저장된 메시지 → API 메시지 */
function toApi(list) {
  const recent = list.slice(-HISTORY_LIMIT);
  // 첫 메시지는 user여야 합니다.
  while (recent.length && recent[0].role !== "user") recent.shift();
  return recent.map((m) => ({ role: m.role, content: m.role === "assistant" ? m.raw || m.text : m.text }));
}

/* ================================================================
   음성: 누르고 말하기 (말이 끊겨도 버튼을 다시 누를 때까지 계속 듣기)
   ================================================================ */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const isAndroid = /Android/i.test(navigator.userAgent);

const listener = {
  rec: null,
  active: false,
  finals: "",
  interim: "",
  onUpdate: () => {},
  onDone: () => {},
  onError: () => {},
  supported: !!SR,

  start() {
    if (!SR) return;
    this.active = true;
    this.finals = "";
    this.interim = "";
    this._open();
  },

  _open() {
    const rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = true;
    // 안드로이드 크롬은 continuous 모드에서 결과가 중복되는 문제가 있어
    // 한 문장씩 받고 끝나면 바로 다시 시작합니다.
    rec.continuous = !isAndroid;
    rec.maxAlternatives = 1;
    let sessionFinal = "";
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) sessionFinal += " " + t;
        else interim += " " + t;
      }
      this.interim = interim.trim();
      this._session = sessionFinal;
      this.onUpdate(this.text(), this.interim);
    };
    rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return; // 말을 멈춘 것뿐 — 계속 듣기
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        this.active = false;
        this.onError("마이크 권한이 없습니다. 브라우저 설정에서 마이크를 허용해 주세요.");
      } else if (e.error === "network") {
        this.active = false;
        this.onError("음성 인식에 인터넷 연결이 필요합니다.");
      }
    };
    rec.onend = () => {
      // 이번 세션에서 확정된 말 + 확정되지 못한 말까지 모두 보관
      const last = (sessionFinal || "") + (this.interim ? " " + this.interim : "");
      this.finals = (this.finals + " " + last).replace(/\s+/g, " ").trim();
      this.interim = "";
      this._session = "";
      if (this.active) {
        // 사용자가 아직 버튼을 안 눌렀으면 (말을 잠깐 멈췄어도) 계속 듣습니다.
        try { this._open(); } catch { setTimeout(() => this.active && this._open(), 250); }
      } else {
        this.onDone(this.finals);
      }
    };
    this.rec = rec;
    this._session = "";
    rec.start();
  },

  text() {
    return (this.finals + " " + (this._session || "")).replace(/\s+/g, " ").trim();
  },

  stop() {
    this.active = false;
    try { this.rec?.stop(); } catch { this.onDone(this.finals); }
  },
};

/* ---------- 읽어주기 ---------- */
let voices = [];
function loadVoices() {
  voices = (window.speechSynthesis?.getVoices() || []).filter((v) => v.lang?.toLowerCase().startsWith("en"));
}
if (window.speechSynthesis) {
  loadVoices();
  speechSynthesis.onvoiceschanged = () => { loadVoices(); if (tab === "settings") render(); };
}
function pickVoice() {
  if (state.settings.voice) {
    const v = voices.find((x) => x.name === state.settings.voice);
    if (v) return v;
  }
  const us = voices.filter((v) => /en[-_]US/i.test(v.lang));
  return us.find((v) => /Samantha|Google US|Natural|Aria|Jenny/i.test(v.name)) || us[0] || voices[0] || null;
}
function speak(text) {
  if (!window.speechSynthesis || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice();
  if (v) u.voice = v;
  u.lang = v?.lang || "en-US";
  u.rate = state.settings.rate;
  speechSynthesis.speak(u);
}
function stopSpeaking() {
  window.speechSynthesis?.cancel();
}

/* ================================================================
   화면
   ================================================================ */
const app = document.getElementById("app");
let tab = "chat"; // chat | notes | settings
let busy = false;
let errorMsg = "";
let draft = "";
let recording = false;
let liveText = "";
let liveInterim = "";
let practice = null; // { ids, i, shown }
const translations = {}; // key → 한국어
const translating = new Set();

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function mode() {
  if (!state.apiKey) return "setup";
  if (!state.level) return "test";
  return "chat";
}

function render() {
  app.replaceChildren();
  const m = mode();
  app.append(
    h("header", { class: "top" },
      h("h1", {}, "English Talk"),
      state.level ? h("span", { class: "badge", title: LEVEL_KO[state.level.cefr] }, state.level.cefr) : null,
    ),
  );
  if (m === "setup") return app.append(renderSetup());

  const pending = state.notes.filter((n) => !n.learned).length;
  app.append(
    h("nav", { class: "tabs" },
      h("button", { class: tab === "chat" ? "on" : "", onclick: () => go("chat") }, m === "test" ? "레벨 테스트" : "대화"),
      h("button", { class: tab === "notes" ? "on" : "", onclick: () => go("notes") },
        "문장 노트", pending ? h("span", { class: "count" }, pending) : null),
      h("button", { class: tab === "settings" ? "on" : "", onclick: () => go("settings") }, "설정"),
    ),
  );
  if (tab === "notes") app.append(renderNotes());
  else if (tab === "settings") app.append(renderSettings());
  else app.append(...renderChat(m));
}

function go(t) {
  if (recording) finishRecording();
  tab = t;
  practice = null;
  render();
}

/* ---------- 처음 설정 ---------- */
function renderSetup() {
  let key = "";
  return h("div", { class: "page" },
    h("div", { class: "card" },
      h("h2", {}, "영어로만 말하는 회화 연습"),
      h("p", {}, "먼저 짧은 레벨 테스트(5문항)로 영어 실력을 확인하고, 그 수준에 맞춰 영어로 대화합니다."),
      h("p", {}, "🎤 버튼을 누르고 천천히 말한 다음, 다 말했으면 다시 누르세요. 중간에 생각하느라 멈춰도 끊기지 않습니다."),
      h("p", {}, "틀리거나 어색한 문장은 고쳐서 보여주고, ", h("b", {}, "문장 노트"), "에 모아서 외울 수 있게 해 줍니다."),
    ),
    h("div", { class: "card" },
      h("h2", {}, "Claude API 키"),
      h("p", { class: "muted" },
        "대화는 Anthropic의 Claude가 합니다. console.anthropic.com 에서 API 키를 만들어 넣어 주세요. ",
        "키는 이 기기의 브라우저에만 저장되고, Anthropic 서버로만 보내집니다."),
      h("label", { class: "field" },
        h("span", {}, "API 키"),
        h("input", { type: "password", placeholder: "sk-ant-...", autocomplete: "off", oninput: (e) => (key = e.target.value.trim()) }),
      ),
      h("button", {
        class: "btn primary big",
        onclick: () => {
          if (!key) return alert("API 키를 넣어 주세요.");
          state.apiKey = key;
          save();
          if (!state.level) startTest();
          else startChat();
        },
      }, "시작하기"),
    ),
  );
}

/* ---------- 대화 / 레벨 테스트 ---------- */
function renderChat(m) {
  const list = m === "test" ? state.test : state.chat;
  const chat = h("div", { class: "chat", id: "chat" });

  if (m === "test") {
    chat.append(h("div", { class: "banner" },
      "📝 레벨 테스트: 질문 5개에 영어로 답해 주세요. 모르면 아는 단어만 말해도 괜찮아요. ",
      "질문을 못 알아들었으면 \"Sorry, can you say that again?\" 이라고 말해 보세요."));
  } else {
    chat.append(h("div", { class: "banner" },
      `💬 ${SCENARIOS[state.scenario]?.ko || "자유 대화"} · 레벨 ${state.level.cefr} — `,
      h("a", { href: "#", onclick: (e) => { e.preventDefault(); openNewChat(); } }, "다른 상황으로 새 대화")));
  }

  list.forEach((msg, idx) => {
    if (msg.hidden) return;
    chat.append(renderMessage(msg, idx, m));
  });

  if (m === "test" && state.pendingLevel) chat.append(renderLevelResult());
  if (busy) chat.append(h("div", { class: "msg tutor" }, h("div", { class: "bubble typing" }, h("i"), h("i"), h("i"))));
  if (errorMsg) {
    chat.append(h("div", { class: "error" }, errorMsg, " ",
      h("button", { class: "btn", onclick: retry }, "다시 시도")));
  }

  requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
  const done = m === "test" && state.pendingLevel;
  return [chat, done ? h("div") : renderComposer(m)];
}

function renderMessage(msg, idx, m) {
  if (msg.role === "assistant") {
    const key = `${m}-${idx}`;
    return h("div", { class: "msg tutor" },
      h("div", { class: "bubble" }, msg.text),
      h("div", { class: "tools" },
        h("button", { class: "tool", onclick: () => speak(msg.text) }, "🔊 듣기"),
        h("button", { class: "tool", onclick: () => toggleTranslate(key, msg.text) },
          translating.has(key) ? "번역 중…" : translations[key] ? "번역 닫기" : "🇰🇷 무슨 뜻?"),
      ),
      translations[key] ? h("div", { class: "ko" }, translations[key]) : null,
    );
  }
  const wrap = h("div", { class: "msg user" }, h("div", { class: "bubble" }, msg.text));
  if (msg.corrections?.length) {
    msg.corrections.forEach((c, ci) => {
      const key = `fix-${m}-${idx}-${ci}`;
      wrap.append(h("div", { class: "fix" },
        h("div", { class: "was" }, h("span", { class: "mark" }, "✗"), c.original),
        h("div", { class: "now" }, h("span", { class: "mark" }, "✓"), c.corrected),
        h("div", { class: "why" }, c.explanation),
        translations[key] ? h("div", { class: "ko" }, translations[key]) : null,
        h("div", { class: "tools" },
          h("button", { class: "tool", onclick: () => speak(c.corrected) }, "🔊 바른 문장 듣기"),
          h("button", { class: "tool", onclick: () => toggleTranslate(key, `${c.corrected}\n(${c.explanation})`) },
            translating.has(key) ? "번역 중…" : translations[key] ? "번역 닫기" : "🇰🇷 무슨 뜻?"),
        ),
      ));
    });
    wrap.append(h("div", { class: "ok-note" }, "📒 문장 노트에 저장했어요"));
  } else if (msg.checked && m === "chat") {
    wrap.append(h("div", { class: "ok-note" }, "👍 Good!"));
  }
  return wrap;
}

function renderComposer(m) {
  const box = h("div", { class: "composer" });
  if (recording) {
    box.append(
      h("div", { class: "live-hint" }, "● 듣고 있어요 — 천천히 말하세요. 다 말했으면 🎤를 다시 누르세요."),
      h("div", { class: "live", id: "live" },
        liveText, " ", h("span", { class: "interim" }, liveInterim)),
    );
  }
  const ta = h("textarea", {
    id: "draft",
    rows: 1,
    placeholder: listener.supported ? "🎤를 누르고 말하거나, 여기에 영어로 쓰세요" : "여기에 영어로 쓰세요",
    value: draft,
    disabled: recording,
    oninput: (e) => { draft = e.target.value; autoGrow(e.target); sendBtn.disabled = busy || !draft.trim(); },
    onkeydown: (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !isTouch()) { e.preventDefault(); send(); }
    },
  });
  const micBtn = h("button", {
    class: "mic" + (recording ? " rec" : ""),
    title: recording ? "다 말했어요" : "누르고 말하기",
    disabled: !listener.supported || (busy && !recording),
    onclick: () => (recording ? finishRecording() : startRecording()),
  }, recording ? "■" : "🎤");
  const sendBtn = h("button", { class: "send", disabled: busy || recording || !draft.trim(), onclick: send }, "보내기");
  box.append(h("div", { class: "compose-row" }, micBtn, ta, sendBtn));
  box.append(h("div", { class: "compose-help" },
    !listener.supported
      ? "이 브라우저는 음성 인식을 지원하지 않습니다. 크롬이나 사파리에서 열면 말로 할 수 있어요."
      : recording ? "버튼을 다시 누를 때까지 계속 듣습니다."
      : state.settings.autoSend ? "🎤 누르고 말하기 → 다 말하면 다시 누르기 → 바로 보냅니다"
      : "🎤 누르고 말하기 → 다 말하면 다시 누르기 → 글자 확인 후 보내기"));
  requestAnimationFrame(() => autoGrow(ta));
  return box;
}

const isTouch = () => matchMedia("(pointer: coarse)").matches;
function autoGrow(ta) {
  ta.style.height = "auto";
  ta.style.height = Math.min(ta.scrollHeight, 140) + "px";
}

function startRecording() {
  stopSpeaking();
  errorMsg = "";
  recording = true;
  liveText = draft.trim();
  liveInterim = "";
  const prefix = draft.trim();
  listener.onUpdate = (text, interim) => {
    liveText = [prefix, text].filter(Boolean).join(" ");
    liveInterim = interim;
    const el = document.getElementById("live");
    if (el) el.replaceChildren(liveText, " ", h("span", { class: "interim" }, liveInterim));
  };
  listener.onDone = (text) => {
    recording = false;
    draft = [prefix, text].filter(Boolean).join(" ").trim();
    render();
    if (state.settings.autoSend && draft) send();
    else document.getElementById("draft")?.focus();
  };
  listener.onError = (msg) => {
    recording = false;
    errorMsg = msg;
    render();
  };
  try {
    listener.start();
  } catch (e) {
    recording = false;
    errorMsg = "음성 인식을 시작하지 못했습니다: " + e.message;
  }
  render();
}

function finishRecording() {
  listener.stop();
}

/* ---------- 보내기 ---------- */
async function send() {
  const text = draft.trim();
  if (!text || busy) return;
  const m = mode();
  const list = m === "test" ? state.test : state.chat;
  list.push({ role: "user", text });
  draft = "";
  save();
  await respond(m);
}

function retry() {
  errorMsg = "";
  respond(mode());
}

async function respond(m) {
  busy = true;
  errorMsg = "";
  render();
  try {
    if (m === "test") await respondTest();
    else await respondChat();
  } catch (err) {
    console.error(err);
    errorMsg = explainError(err);
  } finally {
    busy = false;
    save();
    render();
  }
}

async function respondTest() {
  const answers = state.test.filter((x) => x.role === "user" && !x.hidden).length;
  const messages = toApi(state.test);
  if (answers >= TEST_QUESTIONS) {
    messages.push({ role: "system", content: `The learner has now answered ${TEST_QUESTIONS} questions. Finish the test now: finished=true with their level and summary.` });
  }
  const { text, data } = await ask({
    system: TEST_SYSTEM,
    messages,
    schema: TEST_SCHEMA,
    effort: answers >= TEST_QUESTIONS ? "medium" : "low",
  });
  state.test.push({ role: "assistant", text: data.reply, raw: text });
  if (data.finished && data.level) {
    state.pendingLevel = { cefr: data.level, summary: data.summary, date: Date.now() };
  }
  if (state.settings.autoSpeak) speak(data.reply);
}

async function respondChat() {
  const last = [...state.chat].reverse().find((x) => x.role === "user");
  const { text, data } = await ask({ system: chatSystem(), messages: toApi(state.chat), schema: CHAT_SCHEMA });
  const corrections = (data.corrections || []).filter(
    (c) => c.corrected && norm(c.original) !== norm(c.corrected),
  );
  if (last && !last.hidden) {
    last.corrections = corrections;
    last.checked = true;
    for (const c of corrections) addNote(c);
  }
  state.chat.push({ role: "assistant", text: data.reply, raw: text });
  if (state.settings.autoSpeak) speak(data.reply);
}

const norm = (s) => (s || "").toLowerCase().replace(/[^a-z0-9' ]/g, "").replace(/\s+/g, " ").trim();

function addNote(c) {
  if (state.notes.some((n) => norm(n.corrected) === norm(c.corrected))) return;
  state.notes.unshift({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    original: c.original,
    corrected: c.corrected,
    explanation: c.explanation,
    created: Date.now(),
    learned: false,
  });
}

/* ---------- 번역 (필요할 때만) ---------- */
async function toggleTranslate(key, text) {
  if (translations[key]) {
    delete translations[key];
    return render();
  }
  if (translating.has(key)) return;
  translating.add(key);
  render();
  try {
    const { text: ko } = await ask({
      system: "Translate the user's English text into natural, easy Korean for a Korean English learner. If there is a key phrase or idiom, add one short line explaining it in Korean. Output only the Korean.",
      messages: [{ role: "user", content: text }],
      effort: "low",
      maxTokens: 2000,
    });
    translations[key] = ko;
  } catch (err) {
    translations[key] = "번역 실패: " + explainError(err);
  } finally {
    translating.delete(key);
    render();
  }
}

/* ---------- 레벨 결과 ---------- */
function renderLevelResult() {
  const lv = state.pendingLevel;
  const key = "level-summary";
  return h("div", { class: "card", style: "text-align:center; margin-top:16px" },
    h("div", { class: "muted" }, "레벨 테스트 결과"),
    h("div", { class: "result-level" }, lv.cefr),
    h("p", {}, LEVEL_KO[lv.cefr]),
    h("p", { style: "text-align:left" }, lv.summary),
    translations[key] ? h("div", { class: "ko", style: "max-width:none; text-align:left" }, translations[key]) : null,
    h("div", { class: "row", style: "justify-content:center; margin-top:12px" },
      h("button", { class: "btn", onclick: () => toggleTranslate(key, lv.summary) },
        translating.has(key) ? "번역 중…" : translations[key] ? "번역 닫기" : "🇰🇷 무슨 뜻?"),
      h("button", { class: "btn", onclick: () => speak(lv.summary) }, "🔊 듣기"),
    ),
    h("button", { class: "btn primary big", style: "margin-top:14px", onclick: acceptLevel }, "이 레벨로 대화 시작하기"),
  );
}

function acceptLevel() {
  state.level = state.pendingLevel;
  delete state.pendingLevel;
  state.chat = [];
  save();
  startChat();
}

function startTest() {
  state.test = [{ role: "user", text: "[The learner is ready. Greet them in one short sentence and ask the first, very easy question.]", hidden: true }];
  delete state.pendingLevel;
  save();
  tab = "chat";
  respond("test");
}

function startChat() {
  state.chat = [{ role: "user", text: "[A new conversation starts. Greet the learner briefly and open the situation with an easy first question.]", hidden: true }];
  save();
  tab = "chat";
  respond("chat");
}

function openNewChat() {
  const page = h("div", { class: "page" },
    h("div", { class: "card" },
      h("h2", {}, "새 대화"),
      h("p", { class: "muted" }, "어떤 상황으로 연습할까요? 지금 대화는 지워지고, 문장 노트는 그대로 남아요."),
      h("div", { class: "chips" },
        Object.entries(SCENARIOS).map(([id, s]) =>
          h("button", {
            class: "chip" + (state.scenario === id ? " on" : ""),
            onclick: () => { state.scenario = id; save(); startChat(); },
          }, s.ko))),
      h("button", { class: "btn", onclick: render }, "취소"),
    ),
  );
  app.replaceChildren(app.firstChild, app.children[1], page);
}

/* ---------- 문장 노트 ---------- */
let showLearned = false;
function renderNotes() {
  if (practice) return renderPractice();
  const page = h("div", { class: "page" });
  const todo = state.notes.filter((n) => !n.learned);
  const learned = state.notes.length - todo.length;

  if (!state.notes.length) {
    page.append(h("div", { class: "card" },
      h("h2", {}, "문장 노트"),
      h("p", {}, "대화하면서 틀리거나 어색했던 문장을 바르게 고쳐서 여기에 모아 둡니다."),
      h("p", { class: "muted" }, "아직 저장된 문장이 없어요. 대화를 시작해 보세요!")));
    return page;
  }

  page.append(h("div", { class: "card" },
    h("h2", {}, "문장 노트"),
    h("p", { class: "muted" }, `외울 문장 ${todo.length}개 · 외운 문장 ${learned}개`),
    h("div", { class: "row" },
      h("button", { class: "btn primary", disabled: !todo.length, onclick: () => startPractice() }, "🃏 외우기 연습"),
      learned ? h("button", { class: "btn", onclick: () => { showLearned = !showLearned; render(); } },
        showLearned ? "외운 문장 숨기기" : "외운 문장도 보기") : null,
    ),
  ));

  for (const n of state.notes) {
    if (n.learned && !showLearned) continue;
    const key = "note-" + n.id;
    page.append(h("div", { class: "note" + (n.learned ? " learned" : "") },
      h("div", { class: "now" }, n.corrected),
      h("div", { class: "was" }, n.original),
      h("div", { class: "why" }, n.explanation),
      translations[key] ? h("div", { class: "ko", style: "max-width:none" }, translations[key]) : null,
      h("div", { class: "tools" },
        h("button", { class: "tool", onclick: () => speak(n.corrected) }, "🔊 듣기"),
        h("button", { class: "tool", onclick: () => toggleTranslate(key, `${n.corrected}\n(${n.explanation})`) },
          translating.has(key) ? "번역 중…" : translations[key] ? "번역 닫기" : "🇰🇷 무슨 뜻?"),
        h("button", { class: "tool", onclick: () => { n.learned = !n.learned; save(); render(); } },
          n.learned ? "↩︎ 다시 외우기" : "✓ 외웠어요"),
        h("button", { class: "tool", onclick: () => {
          if (!confirm("이 문장을 지울까요?")) return;
          state.notes = state.notes.filter((x) => x.id !== n.id); save(); render();
        } }, "🗑"),
      ),
      h("div", { class: "date" }, new Date(n.created).toLocaleDateString("ko-KR")),
    ));
  }
  return page;
}

function startPractice() {
  const ids = state.notes.filter((n) => !n.learned).map((n) => n.id);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  practice = { ids, i: 0, shown: false, again: [] };
  render();
}

function renderPractice() {
  const p = practice;
  const page = h("div", { class: "page" });
  if (p.i >= p.ids.length) {
    page.append(h("div", { class: "flash" },
      h("h2", {}, "🎉 끝!"),
      h("p", {}, p.again.length ? `${p.again.length}개는 한 번 더 보면 좋겠어요.` : "모두 외웠어요!"),
      h("div", { class: "row", style: "justify-content:center" },
        p.again.length ? h("button", { class: "btn primary", onclick: () => { practice = { ids: p.again, i: 0, shown: false, again: [] }; render(); } }, "틀린 것만 다시") : null,
        h("button", { class: "btn", onclick: () => { practice = null; render(); } }, "노트로 돌아가기"),
      )));
    return page;
  }
  const n = state.notes.find((x) => x.id === p.ids[p.i]);
  if (!n) { p.i++; return renderPractice(); }
  const next = (knew) => {
    if (knew) n.learned = true;
    else p.again.push(n.id);
    save();
    p.i++;
    p.shown = false;
    render();
  };
  page.append(h("div", { class: "flash" },
    h("div", { class: "progress" }, `${p.i + 1} / ${p.ids.length}`),
    h("div", { class: "q" }, "이 문장을 바르게 고쳐서 소리 내어 말해 보세요"),
    h("div", { class: "was" }, n.original),
    p.shown
      ? [
          h("div", { class: "now" }, n.corrected),
          h("div", { class: "why" }, n.explanation),
          h("div", { class: "row", style: "justify-content:center; margin-top:16px" },
            h("button", { class: "btn", onclick: () => speak(n.corrected) }, "🔊 듣기"),
            h("button", { class: "btn", onclick: () => next(false) }, "😅 아직이요"),
            h("button", { class: "btn primary", onclick: () => next(true) }, "✓ 외웠어요"),
          ),
        ]
      : h("button", { class: "btn primary", style: "margin-top:8px", onclick: () => { p.shown = true; render(); speak(n.corrected); } }, "정답 보기"),
  ));
  page.append(h("button", { class: "btn", onclick: () => { practice = null; render(); } }, "그만하기"));
  return page;
}

/* ---------- 설정 ---------- */
function renderSettings() {
  const s = state.settings;
  const set = (k, v) => { s[k] = v; save(); };
  const page = h("div", { class: "page" });

  page.append(h("div", { class: "card" },
    h("h2", {}, "말하기 · 듣기"),
    h("label", { class: "field" },
      h("span", {}, `읽어주는 속도: ${s.rate.toFixed(2)}배`),
      h("input", { type: "range", min: "0.5", max: "1.3", step: "0.05", value: s.rate, style: "width:100%",
        oninput: (e) => { set("rate", parseFloat(e.target.value)); e.target.previousSibling.textContent = `읽어주는 속도: ${s.rate.toFixed(2)}배`; } }),
    ),
    voices.length ? h("label", { class: "field" },
      h("span", {}, "목소리"),
      h("select", { onchange: (e) => set("voice", e.target.value) },
        h("option", { value: "" }, "자동 선택"),
        voices.map((v) => h("option", { value: v.name, selected: s.voice === v.name }, `${v.name} (${v.lang})`))),
    ) : null,
    h("div", { class: "row" }, h("button", { class: "btn", onclick: () => speak("Hi! How was your day today? Tell me about it.") }, "🔊 들어보기")),
    h("label", { class: "check" },
      h("input", { type: "checkbox", checked: s.autoSpeak, onchange: (e) => set("autoSpeak", e.target.checked) }),
      "선생님 말을 자동으로 읽어주기"),
    h("label", { class: "check" },
      h("input", { type: "checkbox", checked: s.autoSend, onchange: (e) => set("autoSend", e.target.checked) }),
      "🎤 버튼으로 말을 끝내면 확인 없이 바로 보내기"),
  ));

  page.append(h("div", { class: "card" },
    h("h2", {}, "내 레벨"),
    state.level
      ? [h("p", {}, h("b", {}, state.level.cefr), " — ", LEVEL_KO[state.level.cefr]),
         h("p", { class: "muted" }, state.level.summary)]
      : h("p", { class: "muted" }, "아직 레벨 테스트를 하지 않았어요."),
    h("label", { class: "field" },
      h("span", {}, "레벨 직접 바꾸기"),
      h("select", {
        onchange: (e) => {
          if (!e.target.value) return;
          state.level = { cefr: e.target.value, summary: state.level?.summary || "", date: Date.now() };
          delete state.pendingLevel;
          save();
          if (!state.chat.length) { startChat(); tab = "settings"; }
          render();
        },
      },
        h("option", { value: "" }, "선택…"),
        Object.keys(LEVEL_KO).map((lv) => h("option", { value: lv, selected: state.level?.cefr === lv }, `${lv} — ${LEVEL_KO[lv].split(" — ")[0]}`))),
    ),
    h("button", { class: "btn", onclick: () => {
      if (!confirm("레벨 테스트를 다시 할까요? 지금 대화는 지워지고 문장 노트는 남아요.")) return;
      state.level = null; state.chat = []; save(); startTest();
    } }, "레벨 테스트 다시 하기"),
  ));

  let key = state.apiKey;
  page.append(h("div", { class: "card" },
    h("h2", {}, "Claude API 키"),
    h("label", { class: "field" },
      h("input", { type: "password", value: state.apiKey, autocomplete: "off", oninput: (e) => (key = e.target.value.trim()) })),
    h("div", { class: "row" },
      h("button", { class: "btn primary", onclick: () => { state.apiKey = key; save(); alert("저장했어요."); } }, "저장"),
    ),
    h("p", { class: "muted" }, "키는 이 기기 브라우저에만 저장됩니다."),
  ));

  page.append(h("div", { class: "card" },
    h("h2", {}, "데이터"),
    h("div", { class: "row" },
      h("button", { class: "btn", onclick: exportNotes, disabled: !state.notes.length }, "문장 노트 내보내기 (txt)"),
      h("button", { class: "btn danger", onclick: () => {
        if (!confirm("모든 기록(레벨, 대화, 문장 노트, API 키)을 지울까요?")) return;
        localStorage.removeItem(STORE_KEY); state = defaults(); tab = "chat"; render();
      } }, "모두 지우기"),
    ),
  ));
  return page;
}

function exportNotes() {
  const lines = state.notes.map((n) =>
    `✓ ${n.corrected}\n✗ ${n.original}\n  ${n.explanation}\n  (${new Date(n.created).toLocaleDateString("ko-KR")}${n.learned ? ", 외움" : ""})`);
  const blob = new Blob([lines.join("\n\n") + "\n"], { type: "text/plain;charset=utf-8" });
  const a = h("a", { href: URL.createObjectURL(blob), download: "english-notes.txt" });
  document.body.append(a);
  a.click();
  a.remove();
}

/* ================================================================
   시작
   ================================================================ */
render();
// 키는 있는데 아직 아무 대화가 없으면 바로 시작
if (state.apiKey && !state.level && !state.test.length) startTest();
else if (state.apiKey && state.level && !state.chat.length) startChat();
