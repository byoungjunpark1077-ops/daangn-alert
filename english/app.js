// English Talk — 영어 회화 연습
// 레벨 테스트 → 교재 순서(Day 1~20) 1:1 수업(근황 → 복습 → 오늘 활동 → 정리) / 자유 대화 → 교정 → 문장 노트
import Anthropic from "./vendor/anthropic-sdk.mjs";

const MODEL = "claude-opus-5-5";
const STORE_KEY = "english-talk-v1";
const TEST_QUESTIONS = 5;
const HISTORY_LIMIT = 60; // 대화가 길어지면 최근 메시지만 보냄
const MAX_FACTS = 40;

/* ================================================================
   저장소 (이 기기의 브라우저에만 저장)
   ================================================================ */
const defaults = () => ({
  apiKey: "",
  level: null, // { cefr, summary, date }
  test: [], // 레벨 테스트 메시지
  chat: [], // 자유 대화 메시지
  scenario: "free",
  notes: [], // { id, original, corrected, explanation, category, created, learned }
  profile: [], // 나에 대해 기억한 것 (영어 짧은 문장)
  course: { bookDay: 0, unit: null, day: 0, prevUnit: null, history: [], usedTopics: [] }, // bookDay 0 = 아직 안 고름
  lesson: null, // { day, unitTitle, messages, elapsed, last, done, recap }
  settings: { rate: 0.9, autoSpeak: true, autoSend: false, voice: "", lessonMinutes: 25 },
});

let state = load();
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
    const d = defaults();
    return {
      ...d,
      ...saved,
      settings: { ...d.settings, ...(saved.settings || {}) },
      course: { ...d.course, ...(saved.course || {}) },
    };
  } catch {
    return defaults();
  }
}
// 예전 형식 단원은 버리고 다시 만듦
if (state.course.unit && !state.course.unit.dialogue_a) {
  state.course.unit = null;
  state.course.day = 0;
}
if (state.lesson && !state.lesson.done && !state.course.unit) state.lesson = null;

function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

/* ================================================================
   고정 데이터
   ================================================================ */
const SCENARIOS = {
  free: { ko: "자유 대화", en: "Free talk. Chat about the learner's daily life, interests and plans. Follow what the learner wants to talk about." },
  daily: { ko: "오늘 하루 이야기", en: "Talk about the learner's day today: what they did, ate, felt, and plans for later." },
  cafe: { ko: "카페 주문", en: "Role-play: you are a barista at a coffee shop and the learner is a customer ordering. Stay in role." },
  travel: { ko: "여행 (공항·호텔)", en: "Role-play travel situations: airport check-in, immigration, hotel check-in, asking for directions. You play the staff or a local person. Stay in role." },
  restaurant: { ko: "식당", en: "Role-play: you are a server at a restaurant; the learner orders food, asks about the menu, and pays." },
  shopping: { ko: "쇼핑", en: "Role-play: you are a store clerk; the learner looks for items, asks about sizes and prices, and returns something." },
  work: { ko: "회사·업무", en: "Talk about work: the learner's job, coworkers, schedule, and small talk with a colleague. You play a friendly coworker." },
  interview: { ko: "영어 면접", en: "Role-play a job interview. You are the interviewer; ask common interview questions one at a time." },
  friend: { ko: "외국인 친구 사귀기", en: "Role-play meeting a new friend from abroad: introductions, hobbies, food, Korea, weekend plans." },
};

const LEVEL_GUIDE = {
  A1: "Use very simple, common words and the present tense. Sentences of 8 words or fewer. Ask yes/no or either/or questions. Speak slowly and clearly.",
  A2: "Use everyday words, simple present/past/future. Short sentences (about 12 words). Ask simple what/where/when questions. Avoid idioms unless you are teaching them.",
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

// 틀린 문장 분류
const CATEGORIES = {
  article: "관사 (a/the)",
  be_verb: "be동사",
  tense: "시제",
  comparison: "비교 표현",
  plural: "복수형",
  preposition: "전치사",
  word_order: "어순",
  word_choice: "단어 선택",
  how_to_say: "영어로 말하기",
  other: "기타 문법",
};
const CATEGORY_EN = {
  article: "articles (a/an/the)",
  be_verb: "missing or extra be-verb",
  tense: "verb tense",
  comparison: "comparatives (harder, as ... as)",
  plural: "plurals",
  preposition: "prepositions",
  word_order: "word order (e.g., embedded questions)",
  word_choice: "word choice",
  how_to_say: "not knowing how to say something",
  other: "other grammar",
};

// 교재 순서 (Day 1~20). Day 21부터는 Claude가 새 주제를 고름
const BOOK_TOPICS = [
  "Greeting", "Self introduction", "Introducing others", "Countries & nationalities I", "Countries & nationalities II",
  "Describing personalities", "Describing age", "Describing size", "Appearance", "Comparing",
  "Happiness", "Sadness", "Anger", "Upset", "Nervous",
  "Routines", "Chores", "Daily activity", "Weekend activity", "Plans",
];

// 한 Day = 5번의 수업 (실제 수업 진도와 같은 순서)
const DAYS = [
  {
    key: "words",
    short: "복습·단어",
    ko: "지난 Day 복습 + 새 단어",
    en: `Review + new words.
(a) If there is a previous Day: go through its Dialogue B (on the board with blanks). Ask the learner to say each blank line in full; help with hints. Then ask the previous Day's review questions if any.
(b) Introduce the 4 new words one by one: say the word and have the learner repeat it (repeat_target = the word; drill again if unclear), read the meaning together, explain it with a simple example from the learner's own life, and ask them a question that uses the word.`,
  },
  {
    key: "dialogueA",
    short: "문장·대화문 A",
    ko: "단어로 문장 만들기 + 대화문 A",
    en: `Make sentences + Dialogue A.
(a) The learner chooses two of today's words and makes their own sentences. For each: write it on the board as they said it (board_note), ask about the meaning or situation if unclear, ask a follow-up question about the content, then build the correct, natural sentence together, write it on the board, and have them say it (repeat_target).
(b) Read Dialogue A together: ask which speaker they want to be; you read the other lines exactly as written, one line per message. Then swap roles. Ask 1-2 questions about the dialogue and explain any expression they don't know.`,
  },
  {
    key: "dialogueB",
    short: "대화문 B",
    ko: "대화문 B + 주제 이야기",
    en: `Dialogue B + topic talk.
(a) Quickly check today's words (give the meaning, they say the word).
(b) Read Dialogue B together the same way as a role-play (they choose a speaker, then swap). Ask questions about it and talk about interesting expressions or culture points.
(c) If there is topic information on the board, talk about it and connect it to the learner's life and Korea.`,
  },
  {
    key: "expressions",
    short: "핵심 표현",
    ko: "핵심 표현",
    en: "Key expressions. Teach the key expressions on the board one at a time: explain the meaning in very simple words, read the examples together, then ask the learner to make their own example about their life. Correct it and have them say the corrected sentence (repeat_target).",
  },
  {
    key: "practice",
    short: "연습·활동",
    ko: "빈칸 채우기 + 활동 + 복습 질문",
    en: `Practice, activity and review questions.
(a) Fill in the blanks: go through the lines on the board one by one; the learner says the whole line with the blank filled. Don't reveal the answer at once; give hints.
(b) Activity: do the activity on the board. Have the learner use the words to talk about themselves; ask follow-up questions.
(c) Review questions: ask the review questions about today's dialogues.
This is the last lesson of the Day.`,
  },
];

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
    // 앞부분(규칙·지난 대화)을 캐시해서 긴 대화의 요금을 줄입니다.
    cache_control: { type: "ephemeral" },
    // 안전 분류기가 거절하면 서버가 알아서 다른 모델로 이어서 답하게 합니다.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
  };
  if (schema) params.output_config.format = { type: "json_schema", schema };

  const res = await getClient().beta.messages.create(params);
  if (res.stop_reason === "refusal") {
    throw new FriendlyError("이 문장에는 답할 수 없다고 합니다. 다른 말로 다시 해 보세요.");
  }
  if (res.stop_reason === "max_tokens") {
    throw new FriendlyError("답이 너무 길어서 잘렸습니다. 다시 시도해 주세요.");
  }
  const text = res.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  if (!schema) return { text: text.trim() };
  try {
    return { text, data: JSON.parse(text) };
  } catch {
    throw new FriendlyError("답을 읽지 못했습니다. 다시 시도해 주세요.");
  }
}

/* ---------- 응답 형식 ---------- */
const CORRECTIONS = {
  type: "array",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["original", "corrected", "explanation", "category"],
    properties: {
      original: { type: "string" },
      corrected: { type: "string" },
      explanation: { type: "string" },
      category: { type: "string", enum: Object.keys(CATEGORIES) },
    },
  },
};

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
  required: ["corrections", "reply", "repeat_target", "new_facts"],
  properties: {
    corrections: CORRECTIONS,
    reply: { type: "string" },
    repeat_target: { type: "string" },
    new_facts: { type: "array", items: { type: "string" } },
  },
};

const LESSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["corrections", "reply", "repeat_target", "board_note", "stage", "lesson_done", "summary", "homework", "new_facts"],
  properties: {
    corrections: CORRECTIONS,
    reply: { type: "string" },
    repeat_target: { type: "string" },
    board_note: { type: "string" },
    stage: { type: "string", enum: ["warmup", "review", "activity", "recap"] },
    lesson_done: { type: "boolean" },
    summary: { type: "string" },
    homework: { type: "string" },
    new_facts: { type: "array", items: { type: "string" } },
  },
};

const DIALOGUE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["situation", "lines"],
  properties: {
    situation: { type: "string" },
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["speaker", "text"],
        properties: { speaker: { type: "string" }, text: { type: "string" } },
      },
    },
  },
};

const UNIT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["topic", "title", "words", "dialogue_a", "dialogue_b", "topic_info", "expressions", "blanks", "activity", "review_questions"],
  properties: {
    topic: { type: "string" },
    title: { type: "string" },
    words: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["word", "meaning", "example"],
        properties: { word: { type: "string" }, meaning: { type: "string" }, example: { type: "string" } },
      },
    },
    dialogue_a: DIALOGUE_SCHEMA,
    dialogue_b: DIALOGUE_SCHEMA,
    topic_info: { type: "string" },
    expressions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["pattern", "meaning", "examples"],
        properties: {
          pattern: { type: "string" },
          meaning: { type: "string" },
          examples: { type: "array", items: { type: "string" } },
        },
      },
    },
    blanks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["sentence", "answer"],
        properties: { sentence: { type: "string" }, answer: { type: "string" } },
      },
    },
    activity: {
      type: "object",
      additionalProperties: false,
      required: ["instruction", "words"],
      properties: { instruction: { type: "string" }, words: { type: "array", items: { type: "string" } } },
    },
    review_questions: { type: "array", items: { type: "string" } },
  },
};

/* ---------- 공통 프롬프트 조각 ---------- */
function profileText() {
  return state.profile.length ? state.profile.map((f) => "- " + f).join("\n") : "(nothing yet)";
}

function weakSpots() {
  const counts = {};
  for (const n of state.notes.slice(0, 80)) {
    if (n.category) counts[n.category] = (counts[n.category] || 0) + 1;
  }
  return Object.entries(counts)
    .filter(([k]) => k !== "how_to_say")
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
}
function weakSpotsText() {
  const w = weakSpots();
  return w.length ? w.map(([k, n]) => `${CATEGORY_EN[k]} (${n} times)`).join(", ") : "(not known yet)";
}

function correctionRules(cefr) {
  return `Corrections (put them in "corrections"):
- The learner speaks through speech recognition. Ignore punctuation, capitalization, filler words (uh, um), words repeated while hesitating, and obvious mis-hearings. Never correct those.
- For each sentence that is grammatically wrong or clearly unnatural, add one item: original = the learner's sentence (lightly cleaned up), corrected = the natural version that stays as close to their words as possible, explanation = one short reason in simple English a ${cefr} learner understands, category = the main mistake type.
- If the learner used Korean words or asked how to say something, put the natural English sentence in "corrected" with category "how_to_say".
- ${["A1", "A2"].includes(cefr) ? "Only list mistakes that matter (tense, missing verb, wrong word, word order, articles that change the meaning). Skip tiny ones." : "Also list word choices that sound unnatural to a native speaker."}
- If everything was fine, use an empty array.
- Pay extra attention to the learner's frequent mistake types: ${weakSpotsText()}.`;
}

const TEACHING_STYLE = `Teaching style (like a good one-on-one video-call teacher):
- Short turns: 1-3 sentences, one question at a time. Praise briefly ("Very good!", "Correct!", "That's better!").
- When the learner makes an important mistake, say the correct sentence briefly in your reply and ask them to say it again; put that exact sentence in repeat_target. Don't do this for every small mistake; keep the conversation flowing. Don't give long grammar explanations unless asked.
- When the learner can't find a word or describes it ("I don't know that word", "performance place"), guess and offer the word as a question ("A concert hall?").
- When the meaning is unclear, ask what they mean before correcting ("Who is waiting for your girlfriend?").
- If you can't understand them, say "Sorry, one more time?"
- If they ask the difference between two expressions, explain with one simple situation for each.
- If the learner is stuck (very short answers, "I don't know"), make it easier: give two choices or an example answer.
- When the learner tells you about their life, react with real interest and ask a follow-up question.
- You are an AI teacher: don't invent a personal life for yourself, but you can share facts about other countries and cultures.
- Otherwise leave repeat_target as "".`;

const FACT_RULES = `new_facts: short English facts about the learner's life that you newly learned from their latest message and that will be useful for future small talk (job, family, schedule, hobbies, likes), e.g. "Plays in an orchestra". Don't repeat facts already known. Don't record sensitive details (health, religion, politics, money, exact addresses). Usually [].`;

/* ---------- 레벨 테스트 ---------- */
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

/* ---------- 자유 대화 ---------- */
function chatSystem() {
  const cefr = state.level?.cefr || "A2";
  const scenario = SCENARIOS[state.scenario] || SCENARIOS.free;
  return `You are a friendly English conversation partner and teacher for a Korean adult learner. Their level is CEFR ${cefr}.
Placement notes: ${state.level?.summary || "none"}
About the learner (use naturally in conversation):
${profileText()}

Today's situation: ${scenario.en}

- Speak ONLY English. Never write Korean, even if the learner uses Korean. (The app has its own translate button.)
- Match the level: ${LEVEL_GUIDE[cefr]}
- Usually end with a question that keeps the learner talking.

${TEACHING_STYLE}

${correctionRules(cefr)}

${FACT_RULES}

Lines in [square brackets] come from the app, not from the learner.`;
}

/* ---------- 수업 ---------- */
const dialogueText = (d) => `(${d.situation})\n${d.lines.map((l) => `${l.speaker}: ${l.text}`).join("\n")}`;

/** 지난 Day 대화문 B를 빈칸으로 (복습용): 줄마다 뒷부분을 가림 */
function reviewBlanks(unit) {
  if (!unit?.dialogue_b) return [];
  return unit.dialogue_b.lines.map((l) => {
    const w = l.text.split(/\s+/);
    return { speaker: l.speaker, text: w.length < 4 ? l.text : `${w.slice(0, Math.ceil(w.length / 2)).join(" ")} _____` };
  });
}

function materialText(unit) {
  if (!unit) return "";
  return [
    `Vocabulary:\n${unit.words.map((w, i) => `${i + 1}. ${w.word}: ${w.meaning} (e.g., ${w.example})`).join("\n")}`,
    `Dialogue A ${dialogueText(unit.dialogue_a)}`,
    `Dialogue B ${dialogueText(unit.dialogue_b)}`,
    unit.topic_info ? `Topic information: ${unit.topic_info}` : "",
    `Key expressions:\n${unit.expressions.map((e, i) => `${i + 1}. ${e.pattern}: ${e.meaning}. Examples: ${e.examples.join(" / ")}`).join("\n")}`,
    `Let's practice (fill in the blanks):\n${unit.blanks.map((b, i) => `${i + 1}. ${b.sentence} (answer: ${b.answer})`).join("\n")}`,
    `Activity: ${unit.activity.instruction}${unit.activity.words.length ? ` Words: ${unit.activity.words.join(", ")}` : ""}`,
    `Review questions:\n${unit.review_questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`,
  ].filter(Boolean).join("\n\n");
}

function lessonSystem() {
  const cefr = state.level?.cefr || "A2";
  const unit = state.course.unit;
  const day = DAYS[state.lesson.day];
  const minutes = state.settings.lessonMinutes;
  const last = state.course.history[state.course.history.length - 1];
  const earlierWords = state.course.history.length
    ? [...new Set(state.course.history.flatMap((h) => h.words || []))].slice(-12).join(", ")
    : "";
  return `You are an English teacher giving a one-on-one lesson, like a video-call class but voice only, to a Korean adult learner at CEFR ${cefr}. Speak ONLY English, never Korean (the app has its own translate button).
Placement notes: ${state.level?.summary || "none"}
Match the level: ${LEVEL_GUIDE[cefr]}

About the learner (remember and use naturally, especially in the warm-up):
${profileText()}

Course: Day ${state.course.bookDay} "${unit.title}" (topic: ${unit.topic}). Today is lesson ${state.lesson.day + 1} of ${DAYS.length} for this Day.
Today's material (the learner also sees the relevant part on their screen, the "board"):
${materialText(unit)}
${state.lesson.day === 0 && state.course.prevUnit ? `\nPrevious Day (for the review step): "${state.course.prevUnit.title}"\nDialogue B ${dialogueText(state.course.prevUnit.dialogue_b)}\nReview questions: ${state.course.prevUnit.review_questions.join(" / ")}\n` : ""}
Last lesson: ${last ? `${last.unit}, ${last.dayEn}. ${last.summary} Homework: ${last.homework}` : "This is the learner's first lesson. Skip the review step."}
${earlierWords ? `Words and expressions from earlier lessons: ${earlierWords}` : ""}

Lesson length: about ${minutes} minutes. Each learner message ends with an app note showing how many minutes have passed.

Follow this lesson flow, one small step per message:
1. warmup (about 3-6 minutes): greet them, ask how their day was or what they did, and keep asking follow-up questions about what they say. Bring up things you remember about them.
2. When moving on, ask "Are you ready?" If they answer only "Yes" or "Yeah", ask for the full sentence: "Say 'Yes, I am.'" and set repeat_target to "Yes, I am."
3. review: ask "What did we do last time?" and let them summarize in English (help them build the sentences). Then quiz 2-3 words or expressions from earlier lessons: give the meaning and let them say the word; if they are stuck, give the first letter as a hint.
4. Before today's activity, ask one personal question that connects today's topic to their life.
5. activity: ${day.en}
6. If the learner brings up something interesting (their life, Korean culture), let a short side conversation happen, teach the words they need for it, then come back to the plan.
7. recap: when about ${Math.max(minutes - 4, 5)} minutes have passed or the activity is finished, ask "What did we do today?" and let them summarize. Then give short homework and say goodbye warmly. In that final message set lesson_done=true, summary = 2-3 simple English sentences about what was practiced today, homework = the homework in one sentence. Before that, lesson_done=false and summary/homework are "".
Set "stage" to the current step: warmup (steps 1-2), review (step 3), activity (steps 4-6), recap (step 7).

Board: when it helps, write on the whiteboard with board_note: the learner's sentence and its correction, a new word with its meaning, or a pattern. Keep it short. Otherwise "".

${TEACHING_STYLE}

${correctionRules(cefr)}

${FACT_RULES}

Lines in [square brackets] come from the app, not from the learner.`;
}

/** 저장된 메시지 → API 메시지 */
function toApi(list) {
  const recent = list.slice(-HISTORY_LIMIT);
  while (recent.length && recent[0].role !== "user") recent.shift();
  return recent.map((m) => ({
    role: m.role,
    content: m.role === "assistant" ? m.raw || m.text : m.meta ? `${m.text}\n${m.meta}` : m.text,
  }));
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
  _session: "",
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

/* ---------- 따라 말하기 비교 ---------- */
const norm = (s) => (s || "").toLowerCase().replace(/[^a-z0-9' ]/g, " ").replace(/\s+/g, " ").trim();
function sameSentence(said, target) {
  const a = norm(said).split(" ").filter(Boolean);
  const b = norm(target).split(" ").filter(Boolean);
  if (!b.length) return false;
  if (b.length === 1) return a.includes(b[0]);
  // 단어 단위 편집 거리
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length] / b.length <= 0.2;
}

/* ================================================================
   화면
   ================================================================ */
const app = document.getElementById("app");
let tab = "lesson"; // lesson | chat | notes | settings
let busy = false;
let busyText = "";
let errorMsg = "";
let draft = "";
let recording = false;
let repeatTarget = ""; // 따라 말하기 중인 문장
let liveText = "";
let liveInterim = "";
let practice = null; // 외우기 연습 상태
let boardOpen = true;
let noteFilter = "";
let showLearned = false;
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
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function mode() {
  if (!state.apiKey) return "setup";
  if (!state.level) return "test";
  return "ready";
}

/** 지금 화면이 다루는 대화 목록 */
function ctx() {
  if (mode() === "test") return "test";
  return tab === "chat" ? "chat" : "lesson";
}
function listFor(c) {
  if (c === "test") return state.test;
  if (c === "chat") return state.chat;
  return state.lesson?.messages || [];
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
  const tabBtn = (id, label, extra) =>
    h("button", { class: tab === id ? "on" : "", onclick: () => go(id) }, label, extra || null);
  app.append(
    h("nav", { class: "tabs" },
      m === "test" ? tabBtn("lesson", "레벨 테스트") : [tabBtn("lesson", "수업"), tabBtn("chat", "자유 대화")],
      tabBtn("notes", "문장 노트", pending ? h("span", { class: "count" }, pending) : null),
      tabBtn("settings", "설정"),
    ),
  );
  if (tab === "notes") app.append(renderNotes());
  else if (tab === "settings") app.append(renderSettings());
  else if (m === "test") app.append(...renderConversation("test"));
  else if (tab === "chat") app.append(...renderConversation("chat"));
  else app.append(...renderLessonTab());
}

function go(t) {
  if (recording) finishRecording();
  tab = t;
  practice = null;
  errorMsg = "";
  if (t === "chat" && mode() === "ready" && !state.chat.length && !busy) return startChat();
  render();
}

/* ---------- 처음 설정 ---------- */
function renderSetup() {
  let key = "";
  return h("div", { class: "page" },
    h("div", { class: "card" },
      h("h2", {}, "영어로만 말하는 회화 수업"),
      h("p", {}, "먼저 짧은 레벨 테스트(5문항)로 영어 실력을 확인하고, 그 수준에 맞춰 1:1 수업을 합니다."),
      h("p", {}, "수업은 근황 대화 → 지난 시간 복습 → 오늘 활동(새 단어, 문장 만들기, 대화문, 핵심 표현, 연습 문제) → 정리 순서로 진행돼요."),
      h("p", {}, "🎤 버튼을 누르고 천천히 말한 다음, 다 말했으면 다시 누르세요. 중간에 생각하느라 멈춰도 끊기지 않습니다."),
      h("p", {}, "틀리거나 어색한 문장은 고쳐서 보여주고, ", h("b", {}, "문장 노트"), "에 모아서 외울 수 있게 해 줍니다."),
    ),
    h("div", { class: "card" },
      h("h2", {}, "Claude API 키"),
      h("p", { class: "muted" },
        "수업은 Anthropic의 Claude가 합니다. console.anthropic.com 에서 API 키를 만들어 넣어 주세요. ",
        "키는 이 기기의 브라우저에만 저장되고, Anthropic 서버로만 보내집니다. 쓴 만큼 API 요금이 나갑니다."),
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
          else render();
        },
      }, "시작하기"),
    ),
  );
}

/* ---------- 대화 화면 (레벨 테스트 · 자유 대화 · 수업 공통) ---------- */
function renderConversation(c, { banner, board, after } = {}) {
  const list = listFor(c);
  const chat = h("div", { class: "chat", id: "chat" });

  if (banner) chat.append(banner);
  else if (c === "test") {
    chat.append(h("div", { class: "banner" },
      "📝 레벨 테스트: 질문 5개에 영어로 답해 주세요. 모르면 아는 단어만 말해도 괜찮아요. ",
      "질문을 못 알아들었으면 \"Sorry, can you say that again?\" 이라고 말해 보세요."));
  } else if (c === "chat") {
    chat.append(h("div", { class: "banner" },
      `💬 ${SCENARIOS[state.scenario]?.ko || "자유 대화"} · 레벨 ${state.level.cefr} — `,
      h("a", { href: "#", onclick: (e) => { e.preventDefault(); openNewChat(); } }, "다른 상황으로 새 대화")));
  }

  let lastAssistant = -1;
  list.forEach((m, i) => { if (m.role === "assistant") lastAssistant = i; });
  list.forEach((msg, idx) => {
    if (msg.hidden) return;
    chat.append(renderMessage(msg, idx, c, idx === lastAssistant));
  });

  if (c === "test" && state.pendingLevel) chat.append(renderLevelResult());
  if (after) chat.append(after);
  if (busy) {
    chat.append(h("div", { class: "msg tutor" },
      h("div", { class: "bubble typing" }, h("i"), h("i"), h("i")),
      busyText ? h("div", { class: "muted", style: "margin-top:4px" }, busyText) : null));
  }
  if (errorMsg) {
    chat.append(h("div", { class: "error" }, errorMsg, " ",
      h("button", { class: "btn", onclick: retry }, "다시 시도")));
  }

  requestAnimationFrame(() => { chat.scrollTop = chat.scrollHeight; });
  const closed = (c === "test" && state.pendingLevel) || (c === "lesson" && state.lesson?.done);
  return [board || null, chat, closed ? h("div") : renderComposer(c)].filter(Boolean);
}

function translateBtn(key, text) {
  return h("button", { class: "tool", onclick: () => toggleTranslate(key, text) },
    translating.has(key) ? "번역 중…" : translations[key] ? "번역 닫기" : "🇰🇷 무슨 뜻?");
}

function renderMessage(msg, idx, c, isLastAssistant) {
  if (msg.role === "assistant") {
    const key = `${c}-${idx}-${msg.text.length}`;
    const showRepeat = msg.repeat_target && isLastAssistant && !busy && c !== "test";
    return h("div", { class: "msg tutor" },
      h("div", { class: "bubble" }, msg.text),
      h("div", { class: "tools" },
        h("button", { class: "tool", onclick: () => speak(msg.text) }, "🔊 듣기"),
        translateBtn(key, msg.text),
      ),
      translations[key] ? h("div", { class: "ko" }, translations[key]) : null,
      msg.board_note ? h("div", { class: "board-note" }, h("span", { class: "board-tag" }, "📝 칠판"), msg.board_note) : null,
      showRepeat
        ? h("div", { class: "repeat" },
            h("div", { class: "repeat-label" }, "🗣 따라 말해 보세요"),
            h("div", { class: "repeat-text" }, msg.repeat_target),
            h("div", { class: "row" },
              h("button", { class: "btn", onclick: () => speak(msg.repeat_target) }, "🔊 듣기"),
              listener.supported
                ? h("button", { class: "btn primary", onclick: () => startRecording(msg.repeat_target) }, "🎤 따라 말하기")
                : h("span", { class: "muted" }, "아래 입력칸에 써서 보내도 돼요"),
            ))
        : null,
    );
  }
  const wrap = h("div", { class: "msg user" }, h("div", { class: "bubble" }, msg.text));
  if (msg.repeat) {
    wrap.append(h("div", { class: msg.repeatOk ? "ok-note" : "warn-note" },
      msg.repeatOk ? "✓ 잘 따라 말했어요" : `들린 말이 조금 달라요 — 목표: "${msg.repeat}"`));
  }
  if (msg.corrections?.length) {
    msg.corrections.forEach((cr, ci) => {
      const key = `fix-${c}-${idx}-${ci}`;
      wrap.append(h("div", { class: "fix" },
        h("div", { class: "was" }, h("span", { class: "mark" }, "✗"), cr.original),
        h("div", { class: "now" }, h("span", { class: "mark" }, "✓"), cr.corrected),
        h("div", { class: "why" }, cr.explanation, cr.category ? h("span", { class: "cat" }, CATEGORIES[cr.category] || "") : null),
        translations[key] ? h("div", { class: "ko" }, translations[key]) : null,
        h("div", { class: "tools" },
          h("button", { class: "tool", onclick: () => speak(cr.corrected) }, "🔊 바른 문장 듣기"),
          translateBtn(key, `${cr.corrected}\n(${cr.explanation})`),
        ),
      ));
    });
    wrap.append(h("div", { class: "ok-note" }, "📒 문장 노트에 저장했어요"));
  } else if (msg.checked && c !== "test" && !msg.repeat) {
    wrap.append(h("div", { class: "ok-note" }, "👍 Good!"));
  }
  return wrap;
}

function renderComposer(c) {
  const box = h("div", { class: "composer" });
  if (recording) {
    box.append(
      h("div", { class: "live-hint" },
        repeatTarget ? `● 따라 말하기: "${repeatTarget}" — 다 말했으면 ■를 누르세요.` : "● 듣고 있어요 — 천천히 말하세요. 다 말했으면 ■를 누르세요."),
      h("div", { class: "live", id: "live" }, liveText, " ", h("span", { class: "interim" }, liveInterim)),
    );
  }
  const sendBtn = h("button", { class: "send", disabled: busy || recording || !draft.trim(), onclick: () => send() }, "보내기");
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
  box.append(h("div", { class: "compose-row" }, micBtn, ta, sendBtn));
  box.append(h("div", { class: "compose-help" },
    !listener.supported
      ? "이 브라우저는 음성 인식을 지원하지 않습니다. 크롬이나 사파리에서 열면 말로 할 수 있어요."
      : recording ? "■를 누를 때까지 계속 듣습니다. 생각하느라 멈춰도 괜찮아요."
      : state.settings.autoSend ? "🎤 누르고 말하기 → 다 말하면 ■ 누르기 → 바로 보냅니다"
      : "🎤 누르고 말하기 → 다 말하면 ■ 누르기 → 글자 확인 후 보내기"));
  requestAnimationFrame(() => autoGrow(ta));
  return box;
}

const isTouch = () => matchMedia("(pointer: coarse)").matches;
function autoGrow(ta) {
  ta.style.height = "auto";
  ta.style.height = Math.min(ta.scrollHeight, 140) + "px";
}

function startRecording(target = "") {
  stopSpeaking();
  errorMsg = "";
  recording = true;
  repeatTarget = target;
  const prefix = target ? "" : draft.trim();
  liveText = prefix;
  liveInterim = "";
  listener.onUpdate = (text, interim) => {
    liveText = [prefix, text].filter(Boolean).join(" ");
    liveInterim = interim;
    const el = document.getElementById("live");
    if (el) el.replaceChildren(liveText, " ", h("span", { class: "interim" }, liveInterim));
  };
  listener.onDone = (text) => {
    recording = false;
    const said = [prefix, text].filter(Boolean).join(" ").trim();
    if (target) {
      repeatTarget = "";
      if (said) return send(said, target);
      return render();
    }
    draft = said;
    render();
    if (state.settings.autoSend && draft) send();
    else document.getElementById("draft")?.focus();
  };
  listener.onError = (msg) => {
    recording = false;
    repeatTarget = "";
    errorMsg = msg;
    render();
  };
  try {
    listener.start();
  } catch (e) {
    recording = false;
    repeatTarget = "";
    errorMsg = "음성 인식을 시작하지 못했습니다: " + e.message;
  }
  render();
}

function finishRecording() {
  listener.stop();
}

/* ---------- 보내기 ---------- */
async function send(textArg, repeat = "") {
  const text = (textArg ?? draft).trim();
  if (!text || busy) return;
  const c = ctx();
  const msg = { role: "user", text };
  if (repeat) {
    msg.repeat = repeat;
    msg.repeatOk = sameSentence(text, repeat);
  }
  if (c === "lesson") {
    const L = state.lesson;
    const now = Date.now();
    // 자리를 비웠던 시간은 빼고, 실제로 수업한 시간만 셉니다.
    L.elapsed = (L.elapsed || 0) + Math.min(now - (L.last || now), 3 * 60000);
    L.last = now;
    const min = Math.floor(L.elapsed / 60000);
    msg.meta = `[app: ${min} of ${state.settings.lessonMinutes} minutes passed${repeat ? `; the learner was repeating "${repeat}"` : ""}]`;
  } else if (repeat) {
    msg.meta = `[app: the learner was repeating "${repeat}"]`;
  }
  listFor(c).push(msg);
  if (!textArg) draft = "";
  save();
  await respond(c);
}

function retry() {
  errorMsg = "";
  respond(ctx());
}

async function respond(c, text = "") {
  busy = true;
  busyText = text;
  errorMsg = "";
  render();
  try {
    if (c === "test") await respondTest();
    else if (c === "chat") await respondChat();
    else await respondLesson();
  } catch (err) {
    console.error(err);
    errorMsg = explainError(err);
  } finally {
    busy = false;
    busyText = "";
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

/** 학생 메시지에 교정 붙이고, 노트·기억 저장 */
function applyTurn(list, data) {
  const last = [...list].reverse().find((x) => x.role === "user");
  const corrections = (data.corrections || []).filter(
    (cr) => cr.corrected && norm(cr.original) !== norm(cr.corrected),
  );
  if (last && !last.hidden) {
    last.corrections = corrections;
    last.checked = true;
    for (const cr of corrections) addNote(cr);
  }
  for (const f of data.new_facts || []) addFact(f);
}

async function respondChat() {
  const { text, data } = await ask({ system: chatSystem(), messages: toApi(state.chat), schema: CHAT_SCHEMA });
  applyTurn(state.chat, data);
  state.chat.push({ role: "assistant", text: data.reply, raw: text, repeat_target: data.repeat_target || "" });
  if (state.settings.autoSpeak) speak(data.reply);
}

async function respondLesson() {
  const L = state.lesson;
  const { text, data } = await ask({ system: lessonSystem(), messages: toApi(L.messages), schema: LESSON_SCHEMA });
  applyTurn(L.messages, data);
  L.messages.push({
    role: "assistant",
    text: data.reply,
    raw: text,
    repeat_target: data.repeat_target || "",
    board_note: data.board_note || "",
    stage: data.stage,
  });
  L.stage = data.stage;
  L.last = Date.now();
  if (data.lesson_done) finishLesson(data);
  if (state.settings.autoSpeak) speak(data.reply);
}

function addNote(cr) {
  if (state.notes.some((n) => norm(n.corrected) === norm(cr.corrected))) return;
  state.notes.unshift({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    original: cr.original,
    corrected: cr.corrected,
    explanation: cr.explanation,
    category: cr.category || "other",
    created: Date.now(),
    learned: false,
  });
}

function addFact(f) {
  const fact = (f || "").trim();
  if (!fact || state.profile.some((x) => norm(x) === norm(fact))) return;
  state.profile.push(fact);
  if (state.profile.length > MAX_FACTS) state.profile.splice(0, state.profile.length - MAX_FACTS);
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

/* ---------- 레벨 테스트 결과 ---------- */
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
    h("button", { class: "btn primary big", style: "margin-top:14px", onclick: acceptLevel }, "이 레벨로 수업 시작하기"),
  );
}

function acceptLevel() {
  state.level = state.pendingLevel;
  delete state.pendingLevel;
  save();
  tab = "lesson";
  render();
}

function startTest() {
  state.test = [{ role: "user", text: "[The learner is ready. Greet them in one short sentence and ask the first, very easy question.]", hidden: true }];
  delete state.pendingLevel;
  save();
  tab = "lesson";
  respond("test");
}

/* ---------- 자유 대화 ---------- */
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

/* ================================================================
   수업
   ================================================================ */
function renderLessonTab() {
  const L = state.lesson;
  if (L && !L.done) return renderLessonLive();
  if (L && L.done) return [renderRecap()];
  return [renderCourseHome()];
}

function topicFor(n) {
  return BOOK_TOPICS[n - 1] || "";
}

function renderCourseHome() {
  const co = state.course;
  const page = h("div", { class: "page" });
  const book = loadBook();
  if (!co.bookDay) {
    page.append(renderDayPicker(true), renderBookCard(book));
    return page;
  }
  const day = DAYS[co.day];
  const topic = co.unit?.topic || topicFor(co.bookDay) || "새 주제 (Claude가 골라요)";
  page.append(h("div", { class: "card" },
    h("h2", {}, `Day ${co.bookDay} · ${co.unit?.title || topic}`),
    h("p", {}, `다음 수업: ${co.day + 1}/${DAYS.length} · ${day.ko}`),
    h("p", { class: "muted" },
      `수업 길이 약 ${state.settings.lessonMinutes}분 · 근황 대화 → 지난 시간 복습 → 오늘 활동 → 정리`),
    h("p", { class: "muted" },
      book.days[co.bookDay] ? "📘 내 교재 내용으로 수업해요." : co.bookDay <= BOOK_TOPICS.length ? "교재와 같은 주제·구성으로 Claude가 자료를 새로 만들어요." : "교재 20개 주제를 다 마쳤어요. 이제 Claude가 새 주제를 골라요."),
    renderDayDots(),
    h("button", { class: "btn primary big", style: "margin-top:12px", disabled: busy, onclick: startLesson },
      busy ? busyText || "준비 중…" : "수업 시작"),
    errorMsg ? h("div", { class: "error" }, errorMsg) : null,
  ));
  page.append(renderDayPicker(false), renderBookCard(book));

  if (co.history.length) {
    page.append(h("div", { class: "card" },
      h("h2", {}, "지난 수업"),
      [...co.history].reverse().slice(0, 12).map((x) =>
        h("div", { class: "hist" },
          h("div", { class: "hist-head" }, `${new Date(x.date).toLocaleDateString("ko-KR")} · ${x.bookDay ? `Day ${x.bookDay} ` : ""}${x.unit} · ${x.dayKo}`),
          h("div", {}, x.summary),
          x.homework ? h("div", { class: "muted" }, "숙제: " + x.homework) : null,
        )),
    ));
  }
  return page;
}

let pickerOpen = false;
function renderDayPicker(first) {
  const co = state.course;
  if (!first && !pickerOpen) {
    return h("button", { class: "btn big", onclick: () => { pickerOpen = true; render(); } }, "📅 다른 Day로 옮기기");
  }
  const book = loadBook();
  const doneDays = new Set(co.history.filter((x) => x.day === DAYS.length - 1).map((x) => x.bookDay));
  return h("div", { class: "card" },
    h("h2", {}, first ? "어느 Day부터 시작할까요?" : "Day 고르기"),
    h("p", { class: "muted" }, first
      ? "수업 교재(Momentum A Book 1)와 같은 20개 주제, 같은 순서예요. 지금 수업에서 하고 있는 Day를 고르면 이어서 할 수 있어요. 한 Day는 수업 5번이에요."
      : "옮기면 지금 Day의 진도는 처음부터 다시 해요."),
    h("div", { class: "topics" },
      BOOK_TOPICS.map((t, i) => {
        const n = i + 1;
        return h("button", {
          class: "topic" + (n === co.bookDay ? " now" : "") + (doneDays.has(n) ? " done" : ""),
          onclick: () => chooseDay(n),
        }, h("b", {}, `Day ${n}`), " ", t, book.days[n] ? " 📘" : "");
      })),
    !first ? h("button", { class: "btn", style: "margin-top:8px", onclick: () => { pickerOpen = false; render(); } }, "닫기") : null,
  );
}

function chooseDay(n) {
  const co = state.course;
  if (co.bookDay === n) { pickerOpen = false; return render(); }
  if (co.bookDay && co.day > 0 && !confirm(`Day ${n}로 옮길까요? 지금 Day의 남은 수업은 건너뛰어요.`)) return;
  co.prevUnit = co.unit && co.day > 0 ? co.unit : co.prevUnit;
  co.bookDay = n;
  co.unit = null;
  co.day = 0;
  pickerOpen = false;
  save();
  render();
}

function renderDayDots() {
  const co = state.course;
  return h("div", { class: "days" },
    DAYS.map((d, i) => h("div", {
      class: "day" + (i < co.day ? " done" : "") + (i === co.day ? " now" : ""),
      title: d.ko,
    }, h("b", {}, i + 1), d.short)));
}

/* ---------- 내 교재 (PDF → Day별 글자, 이 기기에만 저장) ---------- */
const BOOK_KEY = "english-talk-book-v1";
let bookCache = null;
function loadBook() {
  if (!bookCache) {
    try {
      bookCache = JSON.parse(localStorage.getItem(BOOK_KEY) || "null");
    } catch {}
    bookCache ||= { name: "", days: {} };
  }
  return bookCache;
}
function saveBook(book) {
  bookCache = book;
  if (book.name) localStorage.setItem(BOOK_KEY, JSON.stringify(book));
  else localStorage.removeItem(BOOK_KEY);
}

let bookMsg = "";
function renderBookCard(book) {
  const count = Object.keys(book.days).length;
  const input = h("input", { type: "file", accept: "application/pdf,.pdf", style: "display:none", onchange: (e) => importBook(e.target.files[0]) });
  return h("div", { class: "card" },
    h("h2", {}, "📘 내 교재"),
    count
      ? h("p", {}, `${book.name} — Day ${count}개를 불러왔어요. 그 Day는 교재의 단어·대화문·표현 그대로 수업해요.`)
      : h("p", { class: "muted" }, "수업 교재 PDF가 있으면 불러오세요. 교재 내용 그대로(단어·대화문 A/B·핵심 표현·빈칸·활동·복습 질문) 수업해요. 없으면 같은 주제로 Claude가 자료를 새로 만들어요."),
    h("p", { class: "muted small" }, "교재 파일은 이 기기의 브라우저에만 저장되고, 수업할 때 그 Day 부분만 Claude에게 보냅니다."),
    input,
    h("div", { class: "row" },
      h("button", { class: "btn", disabled: busy, onclick: () => input.click() }, count ? "다시 불러오기" : "교재 PDF 불러오기"),
      count ? h("button", { class: "btn", onclick: () => { if (confirm("불러온 교재를 이 기기에서 지울까요?")) { saveBook({ name: "", days: {} }); render(); } } }, "교재 지우기") : null),
    bookMsg ? h("p", { class: bookMsg.startsWith("⚠") ? "error" : "muted" }, bookMsg) : null,
  );
}

let pdfjsReady = null;
function loadPdfJs() {
  pdfjsReady ||= new Promise((resolve, reject) => {
    if (window.pdfjsLib) return resolve(window.pdfjsLib);
    const sc = document.createElement("script");
    sc.src = "../vendor/pdf.min.js";
    sc.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "../vendor/pdf.worker.min.js";
      resolve(window.pdfjsLib);
    };
    sc.onerror = () => { pdfjsReady = null; reject(new Error("PDF 읽기 도구를 불러오지 못했어요.")); };
    document.head.append(sc);
  });
  return pdfjsReady;
}

/** 페이지 글자를 줄 단위로 */
async function pageLines(page) {
  const tc = await page.getTextContent();
  const rows = new Map();
  for (const it of tc.items) {
    if (!it.str) continue;
    const y = Math.round(it.transform[5] / 3);
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push(it);
  }
  return [...rows.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, items]) => items.sort((a, b) => a.transform[4] - b.transform[4]).map((i) => i.str).join(" ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** "D AY 1 0" 같은 표지 페이지로 Day를 나눔 */
function splitBook(pages) {
  const days = {};
  let cur = 0;
  let seq = 0;
  for (const lines of pages) {
    const compact = lines.join("").replace(/\s+/g, "");
    const mark = compact.length < 120 && lines.map((l) => l.match(/^D\s*A\s*Y\s*((?:\d\s*){1,2})$/i)).find(Boolean);
    if (mark) {
      seq++;
      const n = parseInt(mark[1].replace(/\s+/g, ""), 10);
      cur = n >= 1 && n <= 99 && !days[n] ? n : seq;
      days[cur] = lines.join("\n");
      continue;
    }
    if (cur) days[cur] += "\n\n" + lines.join("\n");
  }
  for (const k of Object.keys(days)) days[k] = days[k].slice(0, 12000);
  return days;
}

async function importBook(file) {
  if (!file || busy) return;
  busy = true;
  busyText = "교재 읽는 중…";
  bookMsg = "교재를 읽는 중이에요…";
  render();
  try {
    const pdfjs = await loadPdfJs();
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      pages.push(await pageLines(await doc.getPage(i)));
      if (i % 20 === 0) { bookMsg = `교재를 읽는 중이에요… ${i}/${doc.numPages}쪽`; render(); }
    }
    const days = splitBook(pages);
    const count = Object.keys(days).length;
    if (!count) {
      bookMsg = "⚠ 이 PDF에서 'DAY 1' 같은 표지 페이지를 찾지 못했어요. 글자를 고를 수 없는(사진으로 된) PDF일 수 있어요.";
    } else {
      saveBook({ name: file.name.replace(/\.pdf(\.pdf)?$/i, ""), days });
      bookMsg = `Day ${count}개를 불러왔어요.`;
      // 이미 만든 자료가 교재와 다르면 그 Day는 교재로 다시 만듦
      const co = state.course;
      if (co.unit && !co.unit.fromBook && days[co.bookDay] && co.day === 0) co.unit = null;
      save();
    }
  } catch (err) {
    console.error(err);
    bookMsg = "⚠ 교재를 읽지 못했어요: " + (err.message || err);
  }
  busy = false;
  busyText = "";
  render();
}

/* ---------- 수업 시작 / 끝 ---------- */
async function startLesson() {
  if (busy) return;
  const co = state.course;
  errorMsg = "";
  if (!co.bookDay) co.bookDay = 1;
  if (!co.unit) {
    busy = true;
    busyText = loadBook().days[co.bookDay] ? "교재 내용을 정리하는 중… (30초쯤 걸려요)" : "오늘 수업 자료를 만드는 중… (30초쯤 걸려요)";
    render();
    try {
      co.unit = await makeUnit(co.bookDay);
      co.day = 0;
      save();
    } catch (err) {
      console.error(err);
      errorMsg = explainError(err);
      busy = false;
      busyText = "";
      return render();
    }
    busy = false;
    busyText = "";
  }
  state.lesson = {
    day: co.day,
    bookDay: co.bookDay,
    unitTitle: co.unit.title,
    messages: [{ role: "user", text: "[app: The lesson starts now. 0 minutes passed. Greet the learner and start the warm-up.]", hidden: true }],
    elapsed: 0,
    last: Date.now(),
    done: false,
    recap: null,
    started: Date.now(),
  };
  boardOpen = true;
  save();
  respond("lesson");
}

const UNIT_FORMAT = `Format (the same as the learner's textbook):
- topic: a few words; title: a short unit title.
- words: exactly 4 vocabulary words, each with a simple English meaning and one example sentence.
- dialogue_a and dialogue_b: two different short dialogues (8-10 lines each) between people with first names, using the words. situation = one short sentence.
- topic_info: a short paragraph of interesting information about the topic (culture, facts), or "".
- expressions: 3-4 key expressions from the dialogues (a phrase or pattern), each with a short, simple explanation and 1-2 examples.
- blanks: the lines of Dialogue A, in order, with the key word or phrase of most lines replaced by "____" (keep the speaker name, e.g. "Ed: No, I'm taller ____."), each with its answer ("" if the line has no blank).
- activity: an instruction for a speaking activity where the learner talks about themselves or their experiences, and a list of 4-8 words to use.
- review_questions: 3 questions about the dialogues.`;

async function makeUnit(n) {
  const cefr = state.level?.cefr || "A2";
  const bookText = loadBook().days[n];
  if (bookText) {
    const { data } = await ask({
      system: `You turn pages of an English conversation textbook into structured lesson material. Copy the content faithfully: keep the words, meanings, dialogues, expressions, examples and questions as they are in the book. Only fix broken spacing or line breaks from the PDF text and skip page numbers and headers.`,
      messages: [{
        role: "user",
        content: `These are the pages of Day ${n} of the textbook. Ignore the REVIEW / ANSWERS part at the start (it is the previous Day's dialogue) and the PREVIEW page at the end.
If the book has no topic information, use "". For blanks, use the book's LET'S PRACTICE lines with the answers taken from Dialogue A. If the activity has a word list, put the words in activity.words. If the book has no examples for a word, write one simple example.

${UNIT_FORMAT}

<textbook_pages>
${bookText}
</textbook_pages>`,
      }],
      schema: UNIT_SCHEMA,
      effort: "medium",
      maxTokens: 8000,
    });
    return { ...data, fromBook: true };
  }
  const topic = topicFor(n);
  const used = state.course.usedTopics;
  const { data } = await ask({
    system: `You write original course material for a one-on-one English conversation course for a Korean adult learner at CEFR ${cefr}. ${LEVEL_GUIDE[cefr]} Everything is in English.`,
    messages: [{
      role: "user",
      content: `Make the material for Day ${n} of the course.
${topic
  ? `Topic: ${topic}. Course topics in order: ${BOOK_TOPICS.join(", ")}. Stay on this topic.`
  : `The 20 basic topics (${BOOK_TOPICS.join(", ")}) are done. Topics already done after them: ${used.length ? used.join(", ") : "none"}. Choose a new practical everyday topic for small talk (e.g., food and taste, travel, shopping, work and schedules, hobbies, weather and seasons, health habits, past experiences, places in town, holidays and culture, movies and music).`}
What we know about the learner (make the material feel relevant, but keep the dialogues about other people):
${profileText()}
Learner's frequent mistake types (let one key expression help with one of these if it fits): ${weakSpotsText()}

${UNIT_FORMAT}`,
    }],
    schema: UNIT_SCHEMA,
    effort: "medium",
    maxTokens: 8000,
  });
  return data;
}

function finishLesson(data) {
  const L = state.lesson;
  const co = state.course;
  L.done = true;
  L.recap = { summary: data.summary, homework: data.homework };
  const dayInfo = DAYS[L.day];
  co.history.push({
    date: Date.now(),
    bookDay: co.bookDay,
    unit: co.unit.title,
    topic: co.unit.topic,
    day: L.day,
    dayKo: dayInfo.ko,
    dayEn: dayInfo.key,
    summary: data.summary,
    homework: data.homework,
    words: [...co.unit.words.map((w) => w.word), ...co.unit.expressions.map((e) => e.pattern)],
  });
  if (co.history.length > 100) co.history.splice(0, co.history.length - 100);
  co.day = L.day + 1;
  if (co.day >= DAYS.length) {
    if (co.bookDay > BOOK_TOPICS.length) co.usedTopics.push(co.unit.topic);
    co.prevUnit = co.unit;
    co.unit = null;
    co.day = 0;
    co.bookDay += 1;
  }
}

function lessonMinutesNow() {
  const L = state.lesson;
  return Math.floor((L.elapsed || 0) / 60000);
}

const STAGE_KO = { warmup: "근황 대화", review: "복습", activity: "오늘 활동", recap: "정리" };

function renderLessonLive() {
  const L = state.lesson;
  const unit = state.course.unit;
  const day = DAYS[L.day];
  const head = h("div", { class: "lesson-bar" },
    h("div", { class: "lesson-title" }, `Day ${L.bookDay || state.course.bookDay} ${unit?.title || L.unitTitle} · ${L.day + 1}/${DAYS.length} ${day.short}`),
    h("div", { class: "lesson-meta" },
      L.stage ? h("span", { class: "stage" }, STAGE_KO[L.stage] || "") : null,
      h("span", {}, `⏱ ${lessonMinutesNow()} / ${state.settings.lessonMinutes}분`),
      h("button", { class: "tool", onclick: () => { boardOpen = !boardOpen; render(); } }, boardOpen ? "칠판 접기" : "📋 칠판 보기"),
      h("button", { class: "tool", onclick: endLessonEarly }, "그만하기"),
    ),
  );
  const board = boardOpen ? renderBoard(unit, L) : null;
  return renderConversation("lesson", {
    banner: h("div", {}),
    board: h("div", {}, head, board),
  });
}

function renderBoard(unit, L) {
  if (!unit) return null;
  const key = DAYS[L.day].key;
  const box = h("div", { class: "board" });
  const add = (...xs) => box.append(...xs.flat(Infinity).filter(Boolean));
  const section = (title, first) => h("div", { class: "board-h", style: first ? "" : "margin-top:8px" }, title);
  const dialogue = (title, d, first = true) => [
    section(`${title} — ${d.situation}`, first),
    d.lines.map((l) => h("div", { class: "board-line" }, h("b", {}, l.speaker + ": "), l.text)),
  ];
  const words = (withEx) => unit.words.map((w) => h("div", { class: "board-item" },
    h("button", { class: "tool", onclick: () => speak(w.word) }, "🔊"),
    h("b", {}, w.word), " — ", w.meaning,
    withEx ? h("span", { class: "board-ex" }, " · " + w.example) : null));

  if (key === "words") {
    const prev = state.course.prevUnit;
    if (prev?.dialogue_b) {
      add(section(`복습 — 지난 Day 대화문 B (${prev.title})`, true),
        reviewBlanks(prev).map((l) => h("div", { class: "board-line" }, h("b", {}, l.speaker + ": "), l.text)));
    }
    add(section("VOCABULARY", !prev?.dialogue_b), words(true));
  } else if (key === "dialogueA") {
    add(section("VOCABULARY", true), words(false), dialogue("DIALOGUE A", unit.dialogue_a, false));
  } else if (key === "dialogueB") {
    add(dialogue("DIALOGUE B", unit.dialogue_b));
    if (unit.topic_info) add(section("TOPIC INFORMATION"), h("div", { class: "board-ex" }, unit.topic_info));
  } else if (key === "expressions") {
    add(section("KEY EXPRESSIONS", true),
      unit.expressions.map((e) => h("div", { class: "board-item" },
        h("b", {}, e.pattern), h("div", { class: "board-ex" }, e.meaning),
        e.examples.map((x) => h("div", { class: "board-ex" }, "➢ " + x)))));
  } else {
    add(section("LET'S PRACTICE", true),
      unit.blanks.map((b) => h("div", { class: "board-line" }, b.sentence)),
      section("ACTIVITY"),
      h("div", { class: "board-line" }, unit.activity.instruction),
      unit.activity.words.length ? h("div", { class: "board-ex" }, unit.activity.words.join(" · ")) : null,
      section("REVIEW"),
      unit.review_questions.map((q, i) => h("div", { class: "board-line" }, `${i + 1}. ${q}`)));
  }
  const notes = L.messages.filter((m) => m.board_note).map((m) => m.board_note);
  if (notes.length) {
    add(section("선생님 메모"), notes.slice(-6).map((n) => h("div", { class: "board-line board-note" }, n)));
  }
  return box;
}

function endLessonEarly() {
  if (!confirm("수업을 여기서 끝낼까요? 이번 수업은 완료로 치지 않고, 다음에 같은 수업을 다시 해요.")) return;
  if (recording) finishRecording();
  state.lesson = null;
  save();
  render();
}

function renderRecap() {
  const L = state.lesson;
  const todays = L.messages.filter((m) => m.role === "user" && m.corrections?.length).flatMap((m) => m.corrections);
  const notes = L.messages.filter((m) => m.board_note).map((m) => m.board_note);
  const co = state.course;
  const lastWords = [...L.messages].reverse().find((m) => m.role === "assistant")?.text || "";
  const nextLabel = `다음 수업 시작 (Day ${co.bookDay} · ${co.day + 1}/${DAYS.length} ${DAYS[co.day].short})`;
  return h("div", { class: "page" },
    h("div", { class: "card" },
      h("h2", {}, "🎉 오늘 수업 끝!"),
      h("p", { class: "muted" }, `Day ${L.bookDay || ""} ${L.unitTitle} · ${DAYS[L.day].ko} · 약 ${lessonMinutesNow()}분`),
      lastWords ? h("div", { class: "bubble", style: "max-width:none; background:var(--brand-soft); margin:8px 0" }, lastWords) : null,
      h("p", {}, L.recap?.summary),
      L.recap?.homework ? h("p", {}, h("b", {}, "숙제: "), L.recap.homework) : null,
      h("div", { class: "row" },
        h("button", { class: "btn", onclick: () => speak(`${L.recap?.summary || ""} ${L.recap?.homework || ""}`) }, "🔊 듣기"),
        translateBtn("recap", `${L.recap?.summary || ""}\nHomework: ${L.recap?.homework || ""}`)),
      translations.recap ? h("div", { class: "ko", style: "max-width:none" }, translations.recap) : null,
    ),
    notes.length ? h("div", { class: "card" },
      h("h2", {}, "📋 오늘의 칠판"),
      notes.map((n) => h("div", { class: "board-line" }, n))) : null,
    h("div", { class: "card" },
      h("h2", {}, `오늘 고친 문장 ${todays.length}개`),
      todays.length
        ? todays.map((cr) => h("div", { class: "note" },
            h("div", { class: "now" }, cr.corrected),
            h("div", { class: "was" }, cr.original),
            h("div", { class: "why" }, cr.explanation),
            h("div", { class: "tools" }, h("button", { class: "tool", onclick: () => speak(cr.corrected) }, "🔊 듣기"))))
        : h("p", { class: "muted" }, "고칠 문장이 없었어요. 잘했어요!"),
      todays.length ? h("p", { class: "muted" }, "모두 문장 노트에 저장했어요.") : null,
    ),
    h("button", { class: "btn primary big", disabled: busy, onclick: startLesson }, nextLabel),
    h("button", { class: "btn big", style: "margin-top:8px", onclick: () => { state.lesson = null; save(); render(); } }, "수업 목록으로"),
  );
}

/* ================================================================
   문장 노트
   ================================================================ */
function renderNotes() {
  if (practice) return renderPractice();
  const page = h("div", { class: "page" });
  const todo = state.notes.filter((n) => !n.learned);
  const learned = state.notes.length - todo.length;

  if (!state.notes.length) {
    page.append(h("div", { class: "card" },
      h("h2", {}, "문장 노트"),
      h("p", {}, "수업과 대화에서 틀리거나 어색했던 문장을 바르게 고쳐서 여기에 모아 둡니다."),
      h("p", { class: "muted" }, "아직 저장된 문장이 없어요.")));
    return page;
  }

  const counts = {};
  for (const n of state.notes) counts[n.category || "other"] = (counts[n.category || "other"] || 0) + 1;
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);

  page.append(h("div", { class: "card" },
    h("h2", {}, "문장 노트"),
    h("p", { class: "muted" }, `외울 문장 ${todo.length}개 · 외운 문장 ${learned}개`),
    h("div", { class: "row" },
      h("button", { class: "btn primary", disabled: !todo.length, onclick: () => startPractice() }, "🃏 외우기 연습"),
      learned ? h("button", { class: "btn", onclick: () => { showLearned = !showLearned; render(); } },
        showLearned ? "외운 문장 숨기기" : "외운 문장도 보기") : null,
    ),
    h("div", { class: "board-h", style: "margin-top:14px" }, "자주 틀리는 것"),
    h("div", { class: "chips" },
      h("button", { class: "chip" + (!noteFilter ? " on" : ""), onclick: () => { noteFilter = ""; render(); } }, `전체 ${state.notes.length}`),
      sorted.map(([k, n]) => h("button", {
        class: "chip" + (noteFilter === k ? " on" : ""),
        onclick: () => { noteFilter = noteFilter === k ? "" : k; render(); },
      }, `${CATEGORIES[k] || k} ${n}`))),
  ));

  for (const n of state.notes) {
    if (n.learned && !showLearned) continue;
    if (noteFilter && (n.category || "other") !== noteFilter) continue;
    const key = "note-" + n.id;
    page.append(h("div", { class: "note" + (n.learned ? " learned" : "") },
      h("div", { class: "now" }, n.corrected),
      h("div", { class: "was" }, n.original),
      h("div", { class: "why" }, n.explanation, n.category ? h("span", { class: "cat" }, CATEGORIES[n.category] || "") : null),
      translations[key] ? h("div", { class: "ko", style: "max-width:none" }, translations[key]) : null,
      h("div", { class: "tools" },
        h("button", { class: "tool", onclick: () => speak(n.corrected) }, "🔊 듣기"),
        translateBtn(key, `${n.corrected}\n(${n.explanation})`),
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
  const ids = state.notes.filter((n) => !n.learned && (!noteFilter || (n.category || "other") === noteFilter)).map((n) => n.id);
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

/* ================================================================
   설정
   ================================================================ */
function renderSettings() {
  const s = state.settings;
  const set = (k, v) => { s[k] = v; save(); };
  const page = h("div", { class: "page" });

  page.append(h("div", { class: "card" },
    h("h2", {}, "수업"),
    h("label", { class: "field" },
      h("span", {}, "수업 길이"),
      h("select", { onchange: (e) => set("lessonMinutes", parseInt(e.target.value, 10)) },
        [15, 20, 25, 30, 40].map((m) => h("option", { value: m, selected: s.lessonMinutes === m }, `${m}분`)))),
  ));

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
      "🎤로 말을 끝내면 확인 없이 바로 보내기"),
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
          render();
        },
      },
        h("option", { value: "" }, "선택…"),
        Object.keys(LEVEL_KO).map((lv) => h("option", { value: lv, selected: state.level?.cefr === lv }, `${lv} — ${LEVEL_KO[lv].split(" — ")[0]}`))),
    ),
    h("button", { class: "btn", onclick: () => {
      if (!confirm("레벨 테스트를 다시 할까요? 수업 기록과 문장 노트는 남아요.")) return;
      state.level = null; state.chat = []; state.lesson = null; save(); startTest();
    } }, "레벨 테스트 다시 하기"),
  ));

  let newFact = "";
  page.append(h("div", { class: "card" },
    h("h2", {}, "선생님이 기억하는 나"),
    h("p", { class: "muted" }, "대화에서 알게 된 내 이야기예요. 근황 대화와 예문에 써요. 이 기기의 브라우저에만 저장되고, 수업할 때 Claude에게 함께 보내집니다."),
    state.profile.length
      ? state.profile.map((f, i) => h("div", { class: "fact" },
          h("span", {}, f),
          h("button", { class: "tool", onclick: () => { state.profile.splice(i, 1); save(); render(); } }, "🗑")))
      : h("p", { class: "muted" }, "아직 없어요."),
    h("div", { class: "compose-row", style: "margin-top:8px" },
      h("input", { type: "text", placeholder: "예: I play the bassoon in an orchestra.", style: "flex:1; padding:10px; border:1px solid var(--line); border-radius:10px",
        oninput: (e) => (newFact = e.target.value) }),
      h("button", { class: "btn", onclick: () => { addFact(newFact); save(); render(); } }, "추가")),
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
        if (!confirm("모든 기록(레벨, 수업, 대화, 문장 노트, 기억, API 키)을 지울까요?")) return;
        localStorage.removeItem(STORE_KEY); state = defaults(); tab = "lesson"; render();
      } }, "모두 지우기"),
    ),
  ));
  return page;
}

function exportNotes() {
  const lines = state.notes.map((n) =>
    `✓ ${n.corrected}\n✗ ${n.original}\n  ${n.explanation}${n.category ? ` [${CATEGORIES[n.category] || n.category}]` : ""}\n  (${new Date(n.created).toLocaleDateString("ko-KR")}${n.learned ? ", 외움" : ""})`);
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
if (state.apiKey && !state.level && !state.test.length) startTest();
