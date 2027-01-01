/* 알림가계부 웹앱 (아이폰·안드로이드) – 구글 시트에 쌓인 문자를 읽어 가계부로 만든다. 데이터는 이 기기(localStorage)에 저장. */
var IS_ANDROID = /Android/i.test(navigator.userAgent);
// 안드로이드 가계부 앱(APK) 안에서 열렸을 때: 앱이 은행·카드 알림을 직접 모아 둔다
var NATIVE = window.GagyebuNative || null;
var APK_URL = 'https://github.com/byoungjunpark1077-ops/daangn-alert/releases/download/gagyebu-android/gagyebu.apk';
(function () {
  'use strict';
  const C = window.GagyebuCore;
  const KEY = 'gagyebu.v1';
  // 상품권·지역화폐 할인율 (save()가 시작할 때도 쓰므로 맨 위에 둔다)
  const RATE_KEY = { '온누리상품권': 'onnuriRate' };   // 광주상생카드는 쓸 때 할인이 아니라 나중에 캐시백
  const RATE_DEFAULT = { onnuriRate: 10, sangsaengRate: 7 };
  const DISCOUNTED = new Set(Object.keys(RATE_KEY));
  const rateVal = k => { const v = S.settings[k]; return Math.min(50, Math.max(0, Number(v == null ? RATE_DEFAULT[k] : v) || 0)); };
  const rateOf = inst => RATE_KEY[inst] ? rateVal(RATE_KEY[inst]) : 0;
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = n => Number(n).toLocaleString('ko-KR') + '원';
  const KIND_LABEL = { EXPENSE: '지출', INCOME: '수입', TRANSFER: '이체' };

  // ---------- 저장 ----------
  function blank() {
    return { entries: [], nextId: 1, lastRow: 0, seen: {}, logs: [], catMemo: {}, settings: { myName: '', url: '', token: '', cycleDay: 8, onnuriRate: 10, sangsaengRate: 7, accounts: [] } };
  }
  let S;
  try { S = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { S = blank(); }
  S.settings = Object.assign(blank().settings, S.settings);
  if (!S.settings.token) {
    const a = new Uint8Array(12); crypto.getRandomValues(a);
    S.settings.token = Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
  }
  S.catMemo = S.catMemo || {};
  // 광주상생카드는 쓸 때 할인이 없다: 예전에 할인을 빼고 넣은 금액을 원래 금액으로 되돌린다
  for (const x of S.entries) {
    if (x.institution !== '광주상생카드' || !x.face || x.face <= x.amount) continue;
    x.amount = x.face; x.face = null;
    if (/^상품권 .*할인/.test(x.memo || '')) x.memo = '';
  }
  // 직접 넣은 카드 이름이 '신한', '비씨'처럼 짧으면 카드 탭에서 따로 묶이니 정식 이름으로
  for (const x of S.entries) if (x.manual && x.instType === 'CARD') { const nm = C.cardName(x.institution); if (nm && nm !== x.institution) x.institution = nm; }
  // '회원님의 아파트 관리비 …' 알림에서 상대방이 '회원'으로 잘못 들어간 것 바로잡기
  for (const x of S.entries) {
    if (x.manual || x.counterparty !== '회원' || !x.raw) continue;
    const cp = C.counterparty(x.raw.replace(/^[^\n]*\n/, ''));
    if (cp && cp !== '회원') { x.counterparty = cp; if (!x.catSet && x.kind === 'EXPENSE') x.category = C.guessCategory(cp, 'EXPENSE', x.institution); }
  }
  // 예전에 '신한카드 지출'로 잘못 들어간 카드값 납부(통장 출금)를 이체로 바로잡는다
  for (const x of S.entries) {
    if (x.manual || x.dupOf != null || x.kind !== 'EXPENSE' || !['CARD', 'BANK'].includes(x.instType) || !x.raw || x.kindSet || x.catSet) continue;
    const q = C.parse(x.raw, '');
    if (!q || !q.cardBill || q.amount !== x.amount) continue;
    Object.assign(x, { institution: q.institution, instType: q.instType, balance: q.balance, kind: 'TRANSFER', category: '이체',
      counterparty: x.counterparty || q.counterparty, memo: x.memo || '카드값 납부 (카드로 쓴 돈은 이미 지출로 들어가 있어요)' });
  }

  // 내가 고친 카테고리를 기억해서, 같은 가게가 다시 나오면 그대로 쓴다.
  const norm = s => String(s || '').replace(/\s+/g, '').toUpperCase();
  const firstWord = s => norm(String(s || '').trim().split(/\s+/)[0]);
  const GENERIC = new Set(['주식회사', '유한회사', '(주)', '주', '㈜']);
  function memoKeys(cp, kind) {
    const keys = [kind + ':' + norm(cp)];
    const f = firstWord(cp);
    if (f.length >= 2 && f !== norm(cp) && !GENERIC.has(f)) keys.push(kind + ':' + f);
    return keys;
  }
  // 내가 만든 카테고리: [{ kind, name, emoji, keys: ['리드', …] }]
  const myCats = kind => (S.settings.cats || []).filter(c => !kind || c.kind === kind);
  function guess(cp, kind, inst) {
    if (kind !== 'TRANSFER' && cp) {
      for (const k of memoKeys(cp, kind)) if (S.catMemo[k]) return S.catMemo[k];
      const lc = cp.toLowerCase();
      for (const c of myCats(kind)) if ((c.keys || []).some(k => k && lc.includes(k.toLowerCase()))) return c.name;
    }
    return C.guessCategory(cp, kind, inst);
  }
  function learn(e, oldCp) {
    if (!e.counterparty || e.kind === 'TRANSFER') return 0;
    for (const k of memoKeys(e.counterparty, e.kind)) S.catMemo[k] = e.category;
    // 이름을 고쳤으면 원래 문자에 찍히는 이름으로도 기억 (예: '주식회사 카' → '카카오선물하기')
    if (oldCp && oldCp !== e.counterparty) {
      for (const k of memoKeys(oldCp, e.kind)) S.catMemo[k] = e.category;
      S.nameMemo = S.nameMemo || {};
      S.nameMemo[norm(oldCp)] = e.counterparty;
    }
    let n = 0;
    for (const x of S.entries) {
      if (x === e || x.kind !== e.kind || !x.counterparty) continue;
      const nm = S.nameMemo && S.nameMemo[norm(x.counterparty)];
      if (nm && nm !== x.counterparty) { x.counterparty = nm; n++; }
      if (x.catSet) continue;
      const c = guess(x.counterparty, x.kind, x.institution);
      if (c !== x.category) { x.category = c; n++; }
    }
    return n;
  }
  // 카드사가 잘라 보낸 이름 중 알아낸 것 (사용자가 따로 고친 이름이 있으면 그게 먼저)
  const KNOWN_NAMES = { '주식회사카': '카카오선물하기' };
  // 카카오페이는 건마다 직접 적으므로, 예전에 기억해 둔 이름·카테고리가 있으면 지운다
  for (const m of [S.catMemo, S.nameMemo]) if (m) for (const k of Object.keys(m)) if (/^(EXPENSE:|INCOME:)?카카오페이/.test(k) || /^카카오페이$/.test(k)) delete m[k];
  const GIFT_RAW = /주식회사\s*카(?![가-힣A-Za-z0-9])/;
  for (const x of S.entries) {
    if (x.manual || !x.raw || !GIFT_RAW.test(x.raw)) continue;
    if (!['주식회사', '주식회사카'].includes(norm(x.counterparty))) continue;
    x.counterparty = (S.nameMemo && S.nameMemo['주식회사카']) || '카카오선물하기';
    if (!x.catSet && x.kind === 'EXPENSE') x.category = guess(x.counterparty, x.kind, x.institution);
  }
  // 규칙이 늘어났을 수 있으니, 직접 고치지 않은 '기타' 내역은 다시 분류한다.
  for (const x of S.entries) {
    if (x.category === '기타' && !x.catSet && x.kind !== 'TRANSFER' && !isKakao(x)) x.category = guess(x.counterparty, x.kind, x.institution);
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); }
    catch (e) { toast('저장 공간이 부족해요. 설정에서 백업 후 오래된 기록을 정리해 주세요.'); }
    if (S.settings.push || NATIVE) writePushConfig();
  }

  // 알림용 설정: 서비스워커가 푸시를 받으면 이 값(지금까지의 이번 기간 누적 + 마지막으로 읽은 줄)에
  // 시트의 새 문자를 더해서 누적을 계산한다.
  function writePushConfig() {
    if (NATIVE) {
      const day = Math.min(28, Math.max(1, Number(S.settings.cycleDay) || 1));
      const d = new Date(); let y = d.getFullYear(), m = d.getMonth();
      if (d.getDate() < day) { m--; if (m < 0) { m = 11; y--; } }
      const start = new Date(y, m, day).getTime(), end = new Date(y, m + 1, day).getTime();
      try { NATIVE.setConfig(JSON.stringify({ cycleDay: day, cycleStart: start, total: billTotal(start, end).sum, push: !!S.settings.push })); } catch (e) { }
      return;
    }
    if (!('caches' in window)) return;
    const day = Math.min(28, Math.max(1, Number(S.settings.cycleDay) || 1));
    const d = new Date(); let y = d.getFullYear(), m = d.getMonth();
    if (d.getDate() < day) { m--; if (m < 0) { m = 11; y--; } }
    const start = new Date(y, m, day).getTime(), end = new Date(y, m + 1, day).getTime();
    const total = billTotal(start, end).sum;
    const cfg = { url: S.settings.url, token: S.settings.token, row: S.lastRow, cycleDay: day, cycleStart: start, total,
      rates: Object.fromEntries(Object.keys(RATE_KEY).map(k => [k, rateOf(k)])) };
    caches.open('gagyebu-config').then(c => c.put('config', new Response(JSON.stringify(cfg), { headers: { 'Content-Type': 'application/json' } }))).catch(() => {});
  }

  const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
  async function postScript(body) {
    const res = await fetch(S.settings.url.trim(), { method: 'POST', body: JSON.stringify(Object.assign({ token: S.settings.token }, body)) });
    return res.json();
  }
  async function enablePush() {
    if (NATIVE) {
      if (!NATIVE.notifAllowed()) { NATIVE.requestNotif(); toast('알림 허용을 눌러 주세요. 그다음 다시 켜기'); return; }
      S.settings.push = true; save(); render(); toast('알림을 켰어요'); return;
    }
    if (!S.settings.url) { toast('먼저 구글 시트를 연결하세요'); return; }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      toast(IS_ANDROID ? '크롬에서 열어야 알림을 켤 수 있어요' : '홈 화면에 추가한 가계부 앱에서 열어야 알림을 켤 수 있어요 (iOS 16.4 이상)'); return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('알림이 허용되지 않았어요. 설정 → 알림 → 가계부에서 허용해 주세요'); return; }
    try {
      if (!S.settings.vapid) {
        const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
        const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
        const raw = await crypto.subtle.exportKey('raw', kp.publicKey);
        S.settings.vapid = { d: jwk.d, pub: b64u(raw) };
      }
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (sub && b64u(sub.options.applicationServerKey || new ArrayBuffer(0)) !== S.settings.vapid.pub) { await sub.unsubscribe(); sub = null; }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(S.settings.vapid.pub) });
      const j = await postScript({ action: 'subscribe', subscription: sub.toJSON(), vapid: S.settings.vapid });
      if (!j.ok) {
        toast(j.error === 'empty' ? '구글 시트 코드를 새 버전으로 바꿔야 해요 (아래 안내 참고)' : '시트 오류: ' + j.error);
        save(); return;
      }
      S.settings.push = true; save(); render();
      toast('알림을 켰어요. 시험 알림을 보내 보세요');
    } catch (e) { toast('알림을 켜지 못했어요: ' + e.message); }
  }
  async function disablePush() {
    if (NATIVE) { S.settings.push = false; save(); render(); toast('알림을 껐어요'); return; }
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
      await postScript({ action: 'unsubscribe' });
    } catch (e) { /* 그래도 끈 걸로 */ }
    S.settings.push = false; save(); render(); toast('알림을 껐어요');
  }
  async function testPush() {
    if (NATIVE) { save(); NATIVE.testNotify(); return; }
    try {
      writePushConfig();
      const j = await postScript({ action: 'testpush' });
      if (j.ok) toast('보냈어요. 몇 초 안에 알림이 와요');
      else if (j.error === 'empty') toast('구글 시트 코드를 새 버전으로 바꿔야 해요 (아래 안내 참고)');
      else toast('알림을 못 보냈어요: ' + (j.error || j.status) + (j.detail ? ' ' + j.detail : ''));
    } catch (e) { toast('시트에 연결하지 못했어요: ' + e.message); }
  }
  save();

  const get = id => S.entries.find(e => e.id === id);

  // ---------- 가계부 규칙 ----------
  function ingest(text, sender, time, fp) {
    if (S.seen[fp]) return null;
    S.seen[fp] = 1;
    if (/^캡처/.test(String(sender || '').trim())) {           // 단축어로 보낸 스크린샷 글자: 확인하고 넣는다
      (S.captures = S.captures || []).push({ time, text });
      S.logs.unshift({ time, sender, text, result: '캡처 · 확인 기다림' });
      return '캡처';
    }
    const p = C.parse(text, sender);
    let result = /\d/.test(text) ? '인식 안 됨' : '금액 없음 (무시)';
    const raw = (sender ? sender + '\n' : '') + text;
    if (p && otherAccount(p.instType, raw)) result = `다른 통장(${C.acctTail(raw)}) → 안 적음`;
    else if (p) result = addParsed(p, time, raw);
    S.logs.unshift({ time, sender, text, result });
    if (S.logs.length > 300) S.logs.length = 300;
    return result;
  }

  // 해외 결제: 문자에 원화가 없으니 같은 카드 직전 '누적'과의 차이로 원화를 맞춘다.
  // 취소는 같은 외화 금액의 승인 건 원화를 그대로 쓴다. 둘 다 안 되면 대략 환율 값 그대로.
  function fixForeign(p, time) {
    const f = p.foreign;
    const same = x => x.foreign && x.institution === p.institution && x.foreign.cur === f.cur && x.foreign.value === f.value;
    if (p.isCancel) {
      const orig = S.entries.filter(x => same(x) && !x.isCancel && x.time <= time).sort((a, b) => b.time - a.time)[0];
      if (orig) return Object.assign({}, p, { amount: orig.amount, fxGuess: !!orig.fxGuess });
    } else if (p.balance != null) {
      const prev = S.entries.filter(x => x.institution === p.institution && x.balance != null && x.time < time &&
        time - x.time < 35 * 86400000 && (!p.accountHint || !x.accountHint || x.accountHint === p.accountHint))
        .sort((a, b) => b.time - a.time)[0];
      const diff = prev ? p.balance - prev.balance : 0;
      if (diff > 0 && diff >= p.amount * 0.6 && diff <= p.amount * 1.6) return Object.assign({}, p, { amount: diff, fxGuess: false });
    }
    return Object.assign({}, p, { fxGuess: true });
  }

  // 상품권 할인: 9만 원 내고 10만 원어치 충전 → 상품권으로 쓴 돈은 실제로 90%만 낸 것
  function applyDiscount(p) {
    const r = rateOf(p.institution);
    if (!r || p.instType !== 'PAY' || p.generalPay || (p.direction === 'IN' && !p.isCancel)) return p;
    const paid = Math.round(p.amount * (100 - r) / 100);
    return Object.assign({}, p, { amount: paid, face: p.amount,
      discountMemo: `상품권 ${won(p.amount)} · 할인 ${r}% 반영` });
  }
  // 충전 알림(상품권 금액)과 통장 출금(낸 돈)이 둘 다 오면 할인율을 저절로 맞춘다
  function learnRate(e) {
    const isCharge = x => x.kind === 'TRANSFER' && x.instType === 'PAY' && x.direction === 'IN' && DISCOUNTED.has(x.institution);
    const isBank = x => x.kind === 'TRANSFER' && x.instType === 'BANK' && x.direction === 'OUT' && /충전/.test(x.memo || '');
    const other = S.entries.find(x => x !== e && Math.abs(x.time - e.time) <= 30 * 60000 &&
      ((isCharge(e) && isBank(x)) || (isBank(e) && isCharge(x))));
    if (!other) return;
    const face = isCharge(e) ? (e.face || e.amount) : (other.face || other.amount);
    const paid = isCharge(e) ? other.amount : e.amount;
    if (paid < face) {
      const r = Math.round((1 - paid / face) * 1000) / 10;
      if (r > 0 && r <= 30) S.settings[RATE_KEY[(isCharge(e) ? e : other).institution]] = r;
    }
  }

  // 알림에 '입금/출금'이 없을 때: 같은 계좌 직전 잔액과 비교해서 정한다
  function fixDirection(p, time) {
    const prev = S.entries.filter(x => x.institution === p.institution && x.balance != null && x.time <= time &&
      (!p.accountHint || !x.accountHint || x.accountHint === p.accountHint)).sort((a, b) => b.time - a.time || b.id - a.id)[0];
    if (prev && prev.balance - p.amount === p.balance) return Object.assign({}, p, { direction: 'OUT' });
    if (prev && prev.balance + p.amount === p.balance) return Object.assign({}, p, { direction: 'IN' });
    if (p.dirHint) return Object.assign({}, p, { direction: p.dirHint });
    return Object.assign({}, p, { direction: 'OUT', dirGuess: true });
  }

  // 고른 통장(끝 4자리)만 적는다. 고른 게 없으면 다 적는다. 카드 알림은 끝자리가 없어서 그대로 적는다
  function otherAccount(instType, raw) {
    const list = S.settings.accounts || [];
    if (!list.length || instType !== 'BANK') return false;
    const t = C.acctTail(raw);
    return !!t && !list.includes(t);
  }
  function dropOtherAccounts() {
    const out = S.entries.filter(e => !e.manual && otherAccount(e.instType, e.raw));
    for (const e of out) remove(e.id);
    return out.length;
  }
  function seenAccounts() {
    const m = {};
    for (const e of S.entries) if (e.instType === 'BANK') { const t = C.acctTail(e.raw); if (t) m[t] = (m[t] || 0) + 1; }
    for (const t of S.settings.accounts || []) m[t] = m[t] || 0;
    return Object.keys(m).sort((a, b) => m[b] - m[a]).map(t => [t, m[t]]);
  }

  function addParsed(p, time, raw) {
    if (p.foreign) p = fixForeign(p, time);
    if (!p.direction) p = fixDirection(p, time);
    const isCharge = p.instType === 'PAY' && p.direction === 'IN' && !p.isCancel && /충전/.test(raw || '');
    const face = p;                                   // 할인 전 금액: 같은 결제의 카드 알림과 맞춰 볼 때 쓴다
    if (!isCharge) p = applyDiscount(p);
    const w = C.TRANSFER_WINDOW_MS;
    const nearby = S.entries.filter(e => Math.abs(e.time - time) <= w);
    const nt = Object.assign({ id: 0, time }, p);

    const byFace = nearby.map(e => e.face ? Object.assign({}, e, { amount: e.face }) : e);
    const hit = C.findDuplicate(nt, nearby) || C.findDuplicate(Object.assign({ id: 0, time }, face), byFace);
    const dup = hit && (nearby.find(e => e.id === hit.id) || hit);
    if (dup) {
      const e = makeEntry(p, time, raw, C.defaultKind(p.direction, p.isCancel));
      e.dupOf = dup.id;
      S.entries.push(e);
      if (!dup.manual && (!dup.counterparty || (dup.instType === C.BANK && p.instType !== C.BANK && p.counterparty))) {
        dup.counterparty = p.counterparty || dup.counterparty;
        dup.category = guess(dup.counterparty, dup.kind, dup.institution);
      }
      return '중복 → 합침';
    }

    const partner = C.findTransferPartner(nt, nearby, S.settings.myName);
    const self = !partner && C.isSelfTransfer(nt, S.settings.myName);
    const topUp = !partner && !self && C.isTopUp(nt, raw);
    const bill = !partner && p.cardBill;
    const kind = (partner || self || topUp || bill) ? 'TRANSFER' : C.defaultKind(p.direction, p.isCancel);
    const e = makeEntry(p, time, raw, kind);
    S.entries.push(e);
    if (partner) { pair(e.id, partner.id); return '이체 (짝 있음)'; }
    if (topUp) { e.memo = e.memo || '충전 (쓴 돈은 결제 알림으로 따로 들어와요)'; learnRate(e); return '이체 (충전)'; }
    if (self) return '이체 (내 이름)';
    if (bill) { e.memo = e.memo || '카드값 납부 (카드로 쓴 돈은 이미 지출로 들어가 있어요)'; return '이체 (카드값 납부)'; }
    return `${KIND_LABEL[kind]} ${won(p.amount)}`;
  }

  function makeEntry(p, time, raw, kind) {
    const nm = p.counterparty && ((S.nameMemo && S.nameMemo[norm(p.counterparty)]) || KNOWN_NAMES[norm(p.counterparty)]);
    if (nm) p = Object.assign({}, p, { counterparty: nm });
    return {
      id: S.nextId++, time, amount: p.amount, direction: p.direction, institution: p.institution,
      instType: p.instType, accountHint: p.accountHint, counterparty: p.counterparty, balance: p.balance,
      isCancel: p.isCancel, category: kind === 'EXPENSE' && p.institution === '카카오페이' ? '기타' : guess(p.counterparty, kind, p.institution),
      memo: p.discountMemo ? p.discountMemo : p.dirGuess ? '들어온 돈인지 나간 돈인지 확인해 주세요' : p.foreign ? `${p.foreign.cur} ${p.foreign.value}${p.fxGuess ? ' · 원화는 대략 환율' : ''}` : '',
      foreign: p.foreign || null, face: p.face || null, fxGuess: !!p.fxGuess, installment: p.installment || 0,
      kind, dupOf: null, pairId: null, manual: false, raw,
    };
  }

  function pair(a, b) {
    const ea = get(a), eb = get(b);
    for (const [x, y] of [[ea, b], [eb, a]]) { x.pairId = y; x.kind = 'TRANSFER'; x.category = '이체'; }
    const insts = new Set([ea.institution, eb.institution]);
    for (const d of S.entries) {
      if (d.dupOf !== a && d.dupOf !== b) continue;
      const prim = get(d.dupOf);
      if (prim && d.institution !== prim.institution && insts.has(d.institution)) d.dupOf = null;
    }
  }

  function unpair(id) {
    const e = get(id); if (!e) return;
    for (const x of [e, get(e.pairId)].filter(Boolean)) {
      x.pairId = null;
      x.kind = C.defaultKind(x.direction, x.isCancel);
      x.category = guess(x.counterparty, x.kind, x.institution);
    }
  }

  function remove(id) {
    const e = get(id); if (!e) return;
    if (e.pairId != null) unpair(id);
    S.entries = S.entries.filter(x => x.id !== id && x.dupOf !== id);
  }

  const signed = e => e.kind === 'EXPENSE' ? (e.direction === 'OUT' ? e.amount : -e.amount)
    : e.kind === 'INCOME' ? (e.direction === 'IN' ? e.amount : -e.amount) : 0;

  // ---------- 앱이 모아 둔 알림 가져오기 (안드로이드 앱) ----------
  function pullNative(opts = {}) {
    if (!NATIVE) return 0;
    let items = [];
    try { items = JSON.parse(NATIVE.pull() || '[]'); } catch (e) { return 0; }
    if (!items.length) return 0;
    let added = 0, maxId = 0;
    for (const it of items) {
      maxId = Math.max(maxId, it.id);
      const fp = 'n:' + it.id + ':' + it.time;
      if (S.seen[fp]) continue;
      // 친구 메신저처럼 돈 알림이 아닌 것은 기록도 남기지 않는다
      if (!C.parse(it.text, it.sender) && !C.findInstitution(it.sender + ' ' + it.text)) { S.seen[fp] = 1; continue; }
      if (ingest(it.text, it.sender, it.time, fp) !== null) added++;
    }
    save();
    try { NATIVE.ack(maxId); } catch (e) { }
    if (added) { render(); if (!opts.quiet) toast(`알림 ${added}개를 넣었어요`); }
    if ((S.captures || []).length && !$('#dlg').open) captureDialog();
    return added;
  }
  window.gagyebuPull = () => pullNative();
  // 뒤로 가기 버튼: 창 닫기 → 설정 하위 화면 닫기 → 앱 나가기
  window.gagyebuBack = () => {
    if ($('#dlg').open) { $('#dlg').close(); return true; }
    if (setSub) { setSub = null; render(); window.scrollTo(0, 0); return true; }
    return false;
  };

  // ---------- 구글 시트 동기화 ----------
  let syncing = false;
  async function sync(opts = {}) {
    const nAdded = pullNative(opts);
    if (NATIVE && !S.settings.url.trim()) { if (opts.loud && !nAdded) toast('새 알림이 없어요'); return; }
    const url = S.settings.url.trim();
    if (!url || syncing) return;
    syncing = true; $('#syncBtn').classList.add('spin');
    try {
      let added = 0, guard = 0;
      while (guard++ < 20) {
        const u = `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(S.settings.token)}&after=${S.lastRow}`;
        const res = await fetch(u, { cache: 'no-store' });
        const j = await res.json();
        if (!j.ok) { toast(j.error === 'token' ? '시트 스크립트의 토큰이 달라요. 설정을 확인하세요.' : '시트 오류: ' + j.error); break; }
        if (!j.rows.length) break;
        j.rows.sort((a, b) => a.row - b.row);
        for (const r of j.rows) {
          const t = r.time || Date.now();
          if (ingest(r.text, r.sender, t, 'row:' + r.row) !== null) added++;
          S.lastRow = Math.max(S.lastRow, r.row);
        }
        if (S.lastRow >= j.last) break;
      }
      save();
      if (added || opts.loud) toast(added ? `문자 ${added}개를 가져왔어요` : '새 문자가 없어요');
      render();
      if ((S.captures || []).length && !$('#dlg').open) captureDialog();
    } catch (e) {
      if (opts.loud) toast('시트에 연결하지 못했어요: ' + e.message);
    } finally {
      syncing = false; $('#syncBtn').classList.remove('spin');
    }
  }

  // ---------- 화면 ----------
  const TAB_KEY = 'gagyebu.tab';
  let tab = localStorage.getItem(TAB_KEY) || 'card';
  let listF = localStorage.getItem('gagyebu.listf') || 'ALL';   // 전체 탭 보기: ALL / EXPENSE / INCOME / TRANSFER
  if (!['card', 'bank', 'list', 'stats', 'settings'].includes(tab)) tab = 'card';
  let month = (() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; })();
  function setAccounts(list) {
    S.settings.accounts = list;
    const n = dropOtherAccounts();
    save(); render();
    toast(n ? `다른 통장 내역 ${n}개를 뺐어요` : list.length ? '저장했어요' : '모든 통장을 적어요');
  }

  function cycleDay() { return Math.min(28, Math.max(1, Number(S.settings.cycleDay) || 1)); }
  // 카드 결제 기간: 매달 cycleDay일 ~ 다음 달 (cycleDay-1)일. 오늘이 들어 있는 기간에서 시작
  let cycle = (() => {
    const d = new Date(); let y = d.getFullYear(), m = d.getMonth();
    if (d.getDate() < cycleDay()) { m--; if (m < 0) { m = 11; y--; } }
    return { y, m };
  })();
  const shift = (o, n) => { const d = new Date(o.y, o.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; };
  function cycleRange() {
    const D = cycleDay();
    return { start: new Date(cycle.y, cycle.m, D).getTime(), end: new Date(cycle.y, cycle.m + 1, D).getTime() };
  }
  function cycleTitle() {
    const { start, end } = cycleRange();
    const a = new Date(start), b = new Date(end - 1);
    return `${a.getMonth() + 1}월 ${a.getDate()}일 ~ ${b.getMonth() + 1}월 ${b.getDate()}일`;
  }

  // 이번 달에 실제로 쓴 돈: 할부는 산 달부터 개월 수만큼 매달 나눠서 (예전에 산 할부의 이번 회차 포함)
  function monthIdx(t) { const d = new Date(t); return d.getFullYear() * 12 + d.getMonth(); }
  function instInfo(e) {
    if (e.dupOf != null || e.kind !== 'EXPENSE' || e.direction !== 'OUT') return null;
    const c = cardTx(e) || e;
    const n = instOfTx(e, c);
    if (!n) return null;
    const cancelled = S.entries.some(x => x.dupOf == null && x.direction === 'IN' && x.isCancel && x.amount === e.amount &&
      x.time > e.time && (cardTx(x) || x).institution === c.institution);
    return { n, cancelled, monthly: Math.round(e.amount / n) };
  }
  function spendIn(e, y, m) {
    if (e.dupOf != null || e.kind !== 'EXPENSE') return 0;
    const mi = y * 12 + m, ii = instInfo(e);
    if (ii) { if (ii.cancelled) return 0; const k = mi - monthIdx(e.time) + 1; return k >= 1 && k <= ii.n ? ii.monthly : 0; }
    if (isInstCancel(e)) return 0;
    return monthIdx(e.time) === mi ? signed(e) : 0;
  }
  // 예전 달에 산 할부 중 이번 달 회차가 있는 것
  function oldInstallments(y, m) {
    const mi = y * 12 + m;
    return S.entries.filter(e => monthIdx(e.time) < mi && spendIn(e, y, m) > 0)
      .map(e => ({ e, ii: instInfo(e), k: mi - monthIdx(e.time) + 1 })).sort((a, b) => b.e.time - a.e.time);
  }

  function monthEntries() {
    const start = new Date(month.y, month.m, 1).getTime();
    const end = new Date(month.y, month.m + 1, 1).getTime();
    return S.entries.filter(e => e.time >= start && e.time < end);
  }

  const BASE_EMOJI = { '식비': '🍚', '카페': '☕', '편의점': '🏪', '마트·쇼핑': '🛒', '교통': '🚕', '주거·통신': '🏠',
    '의료': '💊', '문화·여가': '🎬', '송금': '💸', '선물': '🎁', '리드·악기': '🎷', '기타': '🧾',
    '급여': '💰', '용돈·송금': '💌', '환급·이자': '🏦' };
  const catEmoji = name => { const c = myCats().find(x => x.name === name); return (c && c.emoji) || BASE_EMOJI[name] || '🏷️'; };
  function emoji(e) {
    if (e.kind === 'TRANSFER') return '🔁';
    const mine = myCats().find(x => x.name === e.category);
    if (mine) return mine.emoji || '🏷️';
    if (e.kind === 'INCOME') return '💰';
    return BASE_EMOJI[e.category] || '🧾';
  }

  function render() {
    document.body.className = 'v-' + tab;
    localStorage.setItem(TAB_KEY, tab);
    $('#monthTitle').textContent = tab === 'card' ? cycleTitle() : `${month.y}년 ${month.m + 1}월`;
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + tab));
    if (tab === 'card') renderCard();
    else if (tab === 'bank') renderBank();
    else if (tab === 'list') renderList();
    else if (tab === 'stats') renderStats();
    else renderSettings();
  }

  function renderList() {
    const all = monthEntries();
    const byId = new Map(all.map(e => [e.id, e]));
    const dupCount = {};
    all.forEach(e => { if (e.dupOf != null) dupCount[e.dupOf] = (dupCount[e.dupOf] || 0) + 1; });
    const active = all.filter(e => e.dupOf == null);
    const visible = active.filter(e => !(e.pairId != null && e.direction === 'IN' && byId.has(e.pairId)))
      .sort((a, b) => b.time - a.time || b.id - a.id);
    const income = active.filter(e => e.kind === 'INCOME').reduce((s, e) => s + signed(e), 0);
    const olds = oldInstallments(month.y, month.m);
    const expense = active.filter(e => e.kind === 'EXPENSE').reduce((s, e) => s + spendIn(e, month.y, month.m), 0)
      + olds.reduce((s, x) => s + x.ii.monthly, 0);
    const transfers = visible.filter(e => e.kind === 'TRANSFER').length;
    const left = income - expense;

    let h = noteBanner() + captureBanner();
    h += setupWarn();
    h += `<div class="card">
      <div class="row2"><div data-lf="INCOME"><div class="sub">수입 ›</div><div class="big income">${won(income)}</div></div>
      <div data-lf="EXPENSE" style="text-align:right"><div class="sub">지출 ›</div><div class="big">${won(expense)}</div></div></div>
      <hr><div class="row2"><span>남은 돈</span><b class="${left >= 0 ? 'income' : 'neg'}">${left >= 0 ? '+' : ''}${won(left)}</b></div>
      ${transfers ? `<div class="sub">내 계좌끼리 옮긴 이체 ${transfers}건은 합계에서 뺐어요</div>` : ''}
      <div class="sub">할부는 이번 달에 나가는 회차 금액만 지출로 셌어요</div>
    </div>`;
    const LF = [['ALL', '전체'], ['EXPENSE', '지출'], ['INCOME', '수입'], ['TRANSFER', '이체']];
    h += `<div class="seg" style="margin:10px 0 0">${LF.map(([k, l]) => `<button type="button" data-lf="${k}" class="${listF === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const shown = listF === 'ALL' ? visible : visible.filter(e => e.kind === listF);
    if (listF !== 'ALL') {
      const tot = listF === 'EXPENSE' ? expense : listF === 'INCOME' ? income : shown.reduce((s, e) => s + e.amount, 0);
      h += `<div class="sub" style="margin:8px 4px 0">${LF.find(x => x[0] === listF)[1]} ${shown.length + (listF === 'EXPENSE' ? olds.length : 0)}건 · ${listF === 'INCOME' ? '+' : listF === 'EXPENSE' ? '-' : ''}${won(tot)}</div>`;
    }
    if (olds.length && (listF === 'ALL' || listF === 'EXPENSE')) {
      h += `<div class="day">이번 달 나가는 할부 (예전에 산 것)<span>-${won(olds.reduce((s, x) => s + x.ii.monthly, 0))}</span></div>`;
      for (const { e, ii, k } of olds) {
        h += `<button class="item" data-id="${e.id}"><span class="emo">${emoji(e)}</span>
          <span class="mid"><div class="t">${esc(e.counterparty || e.institution)}</div>
          <div class="s">${esc([e.institution, `${k}/${ii.n}회`, `전체 ${won(e.amount)}`, e.category].filter(Boolean).join(' · '))}</div></span>
          <span class="amt expense">-${won(ii.monthly)}</span></button>`;
      }
    }

    if (!shown.length && listF !== 'ALL') h += `<div class="empty">이 달 ${LF.find(x => x[0] === listF)[1]} 내역이 없어요.</div>`;
    if (!visible.length) h += `<div class="empty">이 달 내역이 없어요.<br>문자가 오면 자동으로 쌓이고, + 로 직접 넣을 수도 있어요.</div>`;

    const days = new Map();
    for (const e of shown) {
      const d = new Date(e.time); const k = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      if (!days.has(k)) days.set(k, []); days.get(k).push(e);
    }
    for (const list of days.values()) {
      const d = new Date(list[0].time);
      const spent = list.filter(e => e.kind === 'EXPENSE').reduce((s, e) => s + spendIn(e, month.y, month.m), 0);
      const got = list.filter(e => e.kind === 'INCOME').reduce((s, e) => s + signed(e), 0);
      const dsum = listF === 'INCOME' ? (got ? `+${won(got)}` : '') : listF === 'TRANSFER' ? '' : (spent ? `-${won(spent)}` : '');
      h += `<div class="day">${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})${dsum ? `<span>${dsum}</span>` : ''}</div>`;
      for (const e of list) {
        const partner = e.pairId != null ? byId.get(e.pairId) || get(e.pairId) : null;
        const title = e.kind === 'TRANSFER' && partner ? `${e.institution} → ${partner.institution}`
          : (e.counterparty || e.institution);
        const t = new Date(e.time);
        const sub = [
          (e.kind !== 'TRANSFER' || !partner) ? payInst(e) : null,
          `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`,
          e.category,
          (ii => ii && !ii.cancelled ? `${ii.n}개월 할부 · 전체 ${won(e.amount)}` : null)(instInfo(e)),
          dupCount[e.id] ? `알림 ${dupCount[e.id] + 1}개 합침` : null,
          e.memo || null,
        ].filter(Boolean).join(' · ');
        let amt, cls;
        if (e.kind === 'TRANSFER') { amt = won(e.amount); cls = 'transfer'; }
        else if (e.kind === 'INCOME') { amt = '+' + won(e.amount); cls = 'income'; }
        else if (e.direction === 'IN') { amt = '+' + won(e.amount) + (e.isCancel ? ' 환불' : ' 돌려받음'); cls = 'income'; }
        else { const ii = instInfo(e); amt = '-' + won(ii && !ii.cancelled ? ii.monthly : e.amount); cls = 'expense'; }
        const nn = needsNote(e);
        h += `<button class="item${nn ? ' need' : ''}" data-id="${e.id}"><span class="emo">${nn ? '✏️' : emoji(e)}</span>
          <span class="mid"><div class="t">${esc(title)}</div><div class="s">${nn ? '내용·카테고리를 적어 주세요 · ' : ''}${esc(sub)}</div></span>
          <span class="amt ${cls}">${amt}</span></button>`;
      }
    }
    $('#tab-list').innerHTML = h;
  }

  const hhmm = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const dayLabel = t => { const d = new Date(t); return `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`; };
  const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
  function itemHtml(id, emo, title, sub, amt, cls) {
    return `<button class="item" data-id="${id}"><span class="emo">${emo}</span>
      <span class="mid"><div class="t">${esc(title)}</div><div class="s">${esc(sub)}</div></span>
      <span class="amt ${cls}">${amt}</span></button>`;
  }
  // 하루씩 묶어서 그린다. rows: [{time, html, sum}]
  // cumLabel 이 있으면 그날까지의 누적도 같이 (rows 는 최신순)
  function byDay(rows, sumLabel, cumLabel) {
    const days = new Map();
    for (const r of rows) { const k = dayKey(r.time); if (!days.has(k)) days.set(k, []); days.get(k).push(r); }
    const lists = [...days.values()];
    const sums = lists.map(l => l.reduce((s, r) => s + (r.sum || 0), 0));
    const cums = []; let acc = 0;
    for (let i = lists.length - 1; i >= 0; i--) { acc += sums[i]; cums[i] = acc; }
    let h = '';
    lists.forEach((list, i) => {
      const parts = [sums[i] ? sumLabel(sums[i]) : null, cumLabel ? cumLabel(cums[i]) : null].filter(Boolean).join(' · ');
      h += `<div class="day">${dayLabel(list[0].time)}${parts ? `<span>${parts}</span>` : ''}</div>` + list.map(r => r.html).join('');
    });
    return h;
  }
  // 카카오페이로 쓴 돈: 무엇에 썼는지·카테고리는 사용자가 직접 적는다 (자동 추측·학습 안 함)
  if (!S.settings.kakaoNoteSince) S.settings.kakaoNoteSince = Date.now();
  function isKakao(e) {
    return e.institution === '카카오페이' || /카카오\s*페이|kakao\s*pay/i.test(e.counterparty || '') ||
      S.entries.some(x => x.dupOf === e.id && x.institution === '카카오페이');
  }
  function needsNote(e) {
    return e.dupOf == null && !e.noted && e.kind === 'EXPENSE' && e.direction === 'OUT' &&
      e.time >= S.settings.kakaoNoteSince && isKakao(e);
  }
  function noteBanner() {
    const list = S.entries.filter(needsNote);
    return list.length ? `<div class="card warn"><h3>✏️ 카카오페이 지출 ${list.length}건</h3>
      <div class="sub">무엇에 썼는지와 카테고리를 적어 주세요.</div><button class="btn" data-note="${list[0].id}">적기</button></div>` : '';
  }
  function captureBanner() {
    const n = (S.captures || []).length;
    return n ? `<div class="card warn"><h3>📸 캡처 ${n}장을 확인해 주세요</h3>
      <div class="sub">찾은 내역을 보고 넣을 것만 고르면 돼요.</div><button class="btn" data-capreview>확인하기</button></div>` : '';
  }
  function connectWarn() {
    return noteBanner() + captureBanner() + setupWarn();
  }
  function setupWarn() {
    if (NATIVE) return NATIVE.listenerEnabled() ? '' : `<div class="card warn"><h3>알림 읽기 권한을 켜 주세요</h3>
      <div class="sub">켜면 은행·카드 알림이 오는 대로 가계부에 들어옵니다.</div>
      <button class="btn" data-go="settings">설정하러 가기</button></div>`;
    return S.settings.url ? '' : `<div class="card warn"><h3>구글 시트 연결이 아직 안 됐어요</h3>
      <div class="sub">연결하면 은행·카드 문자가 자동으로 들어옵니다.</div>
      <button class="btn" data-go="settings">설정하러 가기</button></div>`;
  }

  // ---------- 카드 ----------
  // 카드 결제 = 카드 문자로 들어온 내역 (체크카드 승인과 통장 출금이 합쳐진 경우도 카드로 셈)
  // 삼성페이·온누리 알림이 먼저 와서 대표가 됐어도, 같이 합쳐진 카드가 있으면 '신한카드(삼성페이)'로 보여 준다
  function payInst(e) {
    const c = cardTx(e);
    return c && c !== e ? `${c.institution}(${e.institution})` : e.institution;
  }
  function cardTx(e) {
    if (e.dupOf != null) return null;
    if (e.instType === 'CARD') return e;
    return S.entries.find(x => x.dupOf === e.id && x.instType === 'CARD') || null;
  }
  // 할부: 승인 금액은 산 날 결제기간에 다 잡고, 매달 나눠 낼 돈과 남은 회차는 따로 보여 준다
  function instOf(e) { return e.instSet ? (e.installment || 0) : (e.installment || (e.raw ? C.installmentOf(e.raw) : 0)); }
  function instOfTx(e, c) { return instOf(c) || instOf(e); }
  // 할부로 산 걸 취소한 내역: 할부 목록에서 빠지므로 낼 돈에서도 빼지 않는다(0)
  function isInstCancel(e) {
    if (e.direction !== 'IN' || !e.isCancel) return false;
    const inst = (cardTx(e) || e).institution;
    return S.entries.some(o => o !== e && o.direction === 'OUT' && o.amount === e.amount && o.time <= e.time && cardTx(o) &&
      instOfTx(o, cardTx(o)) && cardTx(o).institution === inst);
  }
  // 다음 달에 낼 돈: 일시불은 산 금액, 할부는 이번 기간 회차 금액(예전에 산 할부 포함), 취소는 뺀다
  function billOf(e, c) {
    const n = e.direction === 'OUT' ? instOfTx(e, c) : 0;
    if (n) return Math.round(e.amount / n);
    if (isInstCancel(e)) return 0;
    return e.direction === 'OUT' ? e.amount : -e.amount;
  }
  function billTotal(start, end) {
    let sum = 0; const per = new Map();
    const add = (k, v) => { sum += v; per.set(k, (per.get(k) || 0) + v); };
    for (const e of S.entries) {
      if (e.time < start || e.time >= end) continue;
      const c = cardTx(e);
      if (!c || (e.direction === 'OUT' && instOfTx(e, c))) continue;    // 할부는 아래에서 회차 금액으로
      if (/체크/.test(c.institution)) continue;                         // 체크카드는 통장에서 바로 나가서 다음 달에 낼 돈이 아님
      add(c.institution, billOf(e, c));
    }
    const ins = installments(start);
    for (const x of ins) add(x.c.institution, x.monthly);
    return { sum, per, ins, lump: sum - ins.reduce((t, x) => t + x.monthly, 0) };
  }
  function cycleIndex(t) {                       // 결제기간 번호 (달 단위)
    const D = cycleDay(), d = new Date(t);
    return d.getFullYear() * 12 + d.getMonth() - (d.getDate() < D ? 1 : 0);
  }
  function installments(start) {
    const now = cycleIndex(start), out = [];
    for (const e of S.entries) {
      const c = cardTx(e);
      if (!c || e.direction !== 'OUT') continue;
      const n = instOf(c) || instOf(e);
      if (!n) continue;
      const cancelled = S.entries.some(x => x.dupOf == null && x.direction === 'IN' && x.isCancel && x.amount === e.amount &&
        x.time > e.time && (cardTx(x) || x).institution === c.institution);
      if (cancelled) continue;
      const k = now - cycleIndex(e.time) + 1;     // 이번 기간이 몇 회차인지
      if (k < 1 || k > n) continue;
      const monthly = Math.round(e.amount / n);
      out.push({ e, c, n, k, monthly, left: e.amount - monthly * k });
    }
    return out.sort((a, b) => b.e.time - a.e.time);
  }
  function renderCard() {
    const { start, end } = cycleRange();
    const list = S.entries.filter(e => e.time >= start && e.time < end)
      .map(e => ({ e, c: cardTx(e) })).filter(x => x.c).sort((a, b) => b.e.time - a.e.time || b.e.id - a.e.id);
    const amt = x => billOf(x.e, x.c);
    const bill = billTotal(start, end), total = bill.sum, cards = bill.per;
    const now = Date.now();
    const daysLeft = now >= start && now < end ? Math.ceil((end - now) / 86400000) : null;
    let h = connectWarn();
    h += `<div class="card"><div class="sub">이번 결제기간 카드값 (다음 달에 낼 돈)</div>
      <div class="big xl">${won(total)}</div>
      <div class="sub">${cycleTitle()}${daysLeft != null ? ` · ${daysLeft}일 남음` : ''} · ${list.length}건${bill.ins.length ? ` · 일시불 ${won(bill.lump)} + 할부 ${won(total - bill.lump)}` : ''}</div>
      ${cards.size ? '<hr>' + [...cards].sort((a, b) => b[1] - a[1]).map(([k, v]) =>
        `<div class="row2"><span>💳 ${esc(k)}</span><b>${won(v)}</b></div>`).join('') : ''}
    </div>`;
    const ins = bill.ins;
    if (ins.length) {
      const monthSum = ins.reduce((s, x) => s + x.monthly, 0);
      h += `<div class="card"><div class="sub">할부 · 이번 결제기간에 낼 할부금</div>
        <div class="big">${won(monthSum)}</div>
        <div class="sub">${ins.length}건 진행 중 · 남은 할부금 ${won(ins.reduce((s, x) => s + x.left, 0))}</div><hr>
        ${ins.map(x => `<div class="row2 inst"><span>${esc(x.c.counterparty || x.e.counterparty || x.c.institution)}
          <small class="muted">${x.k}/${x.n}회 · ${won(x.e.amount)}</small></span><b>${won(x.monthly)}</b></div>`).join('')}
        <div class="sub" style="margin-top:8px">위 카드값에는 할부의 이번 회차 금액만 들어가요. 회차는 산 날의 결제기간을 1회로 셌어요.</div>
      </div>`;
    }
    if (!list.length) h += `<div class="empty">이 기간 카드 사용 내역이 없어요.<br>결제기간 시작일은 설정에서 바꿀 수 있어요 (지금: 매달 ${cycleDay()}일).</div>`;
    h += byDay(list.map(x => {
      const e = x.e, c = x.c;
      const refund = e.direction === 'IN';
      const n = refund ? 0 : instOfTx(e, c);
      const sub = [c.institution, hhmm(e.time), n ? `${n}개월 할부 · 전체 ${won(e.amount)}` : null,
        isInstCancel(e) ? '할부 취소' : null, e.category, e.memo || null].filter(Boolean).join(' · ');
      const shown = n ? Math.round(e.amount / n) : e.amount;
      return { time: e.time, sum: amt(x), html: itemHtml(e.id, refund ? '↩️' : emoji(e), c.counterparty || e.counterparty || c.institution, sub,
        refund ? '+' + won(e.amount) + ' 취소' : '-' + won(shown), refund ? 'income' : 'expense') };
    }), s => (s > 0 ? '-' : '+') + won(Math.abs(s)), c => `누적 ${won(c)}`);
    $('#tab-card').innerHTML = h;
  }

  // ---------- 통장 ----------
  // 은행 입출금 문자. 카드 승인과 합쳐진 통장 출금 문자도 통장 쪽에서는 따로 보여 준다.
  function bankEvents() {
    return S.entries.filter(e => e.instType === 'BANK' &&
      (e.dupOf == null || ((p => !p || p.instType !== 'BANK')(get(e.dupOf)))));
  }
  function renderBank() {
    const evs = bankEvents();
    // 계좌별 지금 잔액: 잔액이 찍힌 마지막 문자 + 그 뒤 들어오고 나간 돈
    const accts = new Map();
    for (const e of evs.slice().sort((a, b) => a.time - b.time || a.id - b.id)) {
      if (!accts.has(e.institution)) accts.set(e.institution, { bal: null, at: null, unsure: false });
      const a = accts.get(e.institution);
      if (e.balance != null) { a.bal = e.balance; a.at = e.time; a.unsure = false; }
      else if (a.bal != null) { a.bal += e.direction === 'IN' ? e.amount : -e.amount; a.at = e.time; a.unsure = true; }
    }
    const known = [...accts].filter(([, a]) => a.bal != null);
    const sumBal = known.reduce((s, [, a]) => s + a.bal, 0);

    const start = new Date(month.y, month.m, 1).getTime(), end = new Date(month.y, month.m + 1, 1).getTime();
    const mon = evs.filter(e => e.time >= start && e.time < end).sort((a, b) => b.time - a.time || b.id - a.id);
    const inSum = mon.filter(e => e.direction === 'IN').reduce((s, e) => s + e.amount, 0);
    const outSum = mon.filter(e => e.direction === 'OUT').reduce((s, e) => s + e.amount, 0);

    let h = connectWarn();
    h += `<div class="card"><div class="sub">지금 통장에 있는 돈</div>
      <div class="big xl">${known.length ? won(sumBal) : '—'}</div>
      ${known.length > 1 ? known.map(([k, a]) => `<div class="row2"><span>🏦 ${esc(k)}</span><b>${won(a.bal)}</b></div>`).join('') : ''}
      <div class="sub">${known.length ? `마지막 입출금 문자 기준 (${known.map(([, a]) => `${new Date(a.at).getMonth() + 1}/${new Date(a.at).getDate()} ${hhmm(a.at)}`).join(', ')})`
        : '잔액이 찍힌 은행 문자가 오면 여기에 나와요.'}${known.some(([, a]) => a.unsure) ? ' · 잔액 없는 문자는 더하고 빼서 계산' : ''}</div>
      <hr><div class="row2"><span>${month.m + 1}월 들어온 돈</span><b class="income">+${won(inSum)}</b></div>
      <div class="row2"><span>${month.m + 1}월 나간 돈</span><b>-${won(outSum)}</b></div>
    </div>`;
    if (!mon.length) h += `<div class="empty">이 달 통장 입출금 내역이 없어요.</div>`;
    h += byDay(mon.map(e => {
      const inn = e.direction === 'IN';
      const prim = e.dupOf != null ? get(e.dupOf) || e : e;
      const sub = [hhmm(e.time), e.balance != null ? `잔액 ${won(e.balance)}` : null,
        accts.size > 1 ? e.institution : null, e.kind === 'TRANSFER' ? '이체' : prim.category].filter(Boolean).join(' · ');
      const title = e.counterparty || prim.counterparty || (inn ? '입금' : '출금');
      return { time: e.time, sum: inn ? e.amount : -e.amount, html: itemHtml(prim.id, inn ? '➕' : '➖', title, sub,
        (inn ? '+' : '-') + won(e.amount), inn ? 'income' : 'expense') };
    }), s => (s > 0 ? '+' : '-') + won(Math.abs(s)));
    $('#tab-bank').innerHTML = h;
  }

  function bars(pairs, total) {
    return pairs.map(([k, v]) => {
      const f = v / total;
      return `<div class="bar"><div class="row2"><span>${esc(k)}</span><b>${won(v)} (${Math.round(f * 100)}%)</b></div>
        <div class="track"><div class="fill" style="width:${Math.min(100, f * 100)}%"></div></div></div>`;
    }).join('');
  }

  function renderStats() {
    const exp = S.entries.filter(e => e.dupOf == null && e.kind === 'EXPENSE');
    const group = key => {
      const m = {}; exp.forEach(e => { const v = spendIn(e, month.y, month.m); if (!v) return;
        const k = key === 'institution' ? ((cardTx(e) || e).institution) : e[key]; m[k] = (m[k] || 0) + v; });
      return Object.entries(m).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    };
    const cats = group('category'), insts = group('institution');
    const total = Math.max(1, cats.reduce((s, [, v]) => s + v, 0));
    $('#tab-stats').innerHTML = `<div class="card"><h3>카테고리별 지출</h3>
        ${cats.length ? bars(cats, total) : '<div class="sub">이 달 지출이 없어요.</div>'}</div>
      ${insts.length ? `<div class="card"><h3>결제 수단별 지출</h3>${bars(insts, total)}</div>` : ''}`;
  }

  // 안드로이드: MacroDroid 앱이 은행·카드 앱 알림과 은행 문자를 시트로 보낸다 (시트 코드는 그대로)
  function androidAuto(st) {
    const body = `{"token": "${st.token}", "text": title ++ " " ++ msg, "sender": pkg}`;
    const filt = 'matches(pkg, ".*(shinhan|shcard|hana|spay|onnuri|komsco).*") || (matches(pkg, ".*messag.*") && matches(msg, "(?s).*광주은행.*"))';
    return `<div class="gtitle">Automate (무료) · 복사해서 쓰는 값</div>
      <div class="group pad"><div class="sub">ⓐ 시트 주소</div>${copyBox('cUrl', st.url || '(구글 시트 연결을 먼저 하세요)')}
        <div class="sub">ⓑ 거를 조건</div>${copyBox('cFilt', filt)}
        <div class="sub">ⓒ 보낼 내용</div>${copyBox('cBody', body)}</div>
      <div class="group pad"><ol class="steps">
        <li>Automate → <b>＋</b>(새 흐름). <b>Flow beginning</b> 블록이 이미 있어요</li>
        <li>블록 추가 → <b>Notification posted?</b> (알림 게시됨?)
          <br>Package는 <b>비워 두기</b>, Proceed는 <b>When changed</b>
          <br>아래 출력 칸에 <b>Package</b> = <code>pkg</code>, <b>Title</b> = <code>title</code>, <b>Message</b> = <code>msg</code> (변수 이름 그대로 적기)</li>
        <li>블록 추가 → <b>Expression true?</b> (식 참?) → Expression에 ⓑ 붙여넣기</li>
        <li>블록 추가 → <b>HTTP request</b>
          <br>Request URL: ⓐ 붙여넣기 · Request method: <b>POST</b>
          <br>Request content type: <b>application/x-www-form-urlencoded</b>
          <br>Request content: ⓒ 붙여넣기 (오른쪽 <b>fx</b>를 눌러 식으로 바꾼 다음)</li>
        <li>선 잇기: Flow beginning → Notification posted? → Expression true?
          <br>Expression true?의 <b>Yes</b> → HTTP request, <b>No</b> → Notification posted?로 되돌리기
          <br>HTTP request의 <b>OK</b>와 <b>실패(오른쪽)</b> 둘 다 → Notification posted?로 되돌리기</li>
        <li>저장 → <b>Start</b>. 알림 접근 권한을 달라고 하면 허용</li></ol></div>
      <div class="gtitle">MacroDroid (체험 기간 뒤에는 광고 또는 유료)</div>
      <div class="group pad"><div class="sub">토큰</div>${copyBox('cTok', st.token)}</div>
      <div class="gtitle">① 은행·카드·페이 앱 알림</div>
      <div class="group pad"><ol class="steps">
        <li>Play 스토어에서 <b>MacroDroid</b> 설치 → <b>매크로 추가</b></li>
        <li>트리거 <b>＋</b> → <b>기기 이벤트 → 알림</b> → <b>알림 수신</b> → 앱 고르기:
          신한 SOL뱅크, 신한 SOL페이, 카카오페이, 디지털온누리 등 <b>여러 개 한 번에</b> 골라도 돼요 → 내용은 <b>모두</b></li>
        <li>액션 <b>＋</b> → <b>웹 상호작용 → HTTP 요청</b> → 방식 <b>POST</b>, URL에 위 시트 주소</li>
        <li><b>쿼리 매개변수</b>에 3개 추가 (값은 오른쪽 <b>…</b>/매직 텍스트로 넣기)<br>
          <code>token</code> = 토큰<br>
          <code>text</code> = <code>{not_title} {notification}</code><br>
          <code>sender</code> = <code>{not_app_name}</code></li>
        <li>저장 (이름: 가계부 앱알림). MacroDroid가 <b>알림 접근 권한</b>을 달라고 하면 허용</li></ol></div>
      <div class="gtitle">② 문자로 오는 은행 (광주은행 등)</div>
      <div class="group pad"><ol class="steps">
        <li>매크로 하나 더 → 트리거 <b>알림 수신</b> → 앱: <b>메시지</b>(문자 앱)</li>
        <li>알림 내용 → <b>포함</b>: <code>광주은행</code> (다른 은행 문자도 받으려면 그 이름을 추가) → 친구 문자는 안 보내져요</li>
        <li>액션은 ①과 똑같이, <code>sender</code>만 <code>{not_title}</code>(보낸 사람)</li></ol></div>
      <div class="gtitle">꼭 해 둘 것</div>
      <div class="group pad"><ol class="steps">
        <li>휴대폰 설정 → 애플리케이션 → Automate(또는 MacroDroid) → 배터리 → <b>제한 없음</b> (안 하면 가끔 안 보내져요)</li>
        <li>은행·카드 앱의 푸시 알림은 <b>켜 둬야</b> 해요. 알림을 보고 보내는 방식이에요.</li>
        <li>결제 한 번 해 보고 설정 → <b>최근 받은 알림</b>에 들어왔는지 확인</li></ol></div>
      <div class="foot">시트 코드는 바꿀 필요 없어요. 아이폰 단축어와 같은 곳으로 보내요.</div>`;
  }

  function copyBox(id, value) {
    return `<div class="copybox"><input id="${id}" readonly value="${esc(value)}"><button data-copy="${id}">복사</button></div>`;
  }

  // ---------- 설정 (목록 → 하위 화면) ----------
  let setSub = null;     // 열려 있는 하위 화면
  let catKind = 'EXPENSE';
  const APP_VERSION = '1.52';

  function row(sub, icon, color, label, value) {
    return `<button class="srow" data-sub="${sub}"><span class="ic" style="background:${color}">${icon}</span>
      <span class="lbl">${label}</span>${value != null ? `<span class="val">${esc(String(value))}</span>` : ''}<span class="chev">›</span></button>`;
  }
  const group = (title, rows) => `${title ? `<div class="gtitle">${title}</div>` : ''}<div class="group">${rows.join('')}</div>`;

  const SUBS = {
    name: '내 이름', accounts: '가계부에 적을 통장', cycle: '카드 결제기간', cats: '카테고리', onnuri: '온누리상품권 할인율',
    push: '카드 결제 알림', sheet: '구글 시트 연결', shortcut: IS_ANDROID ? '알림 자동 기록 (안드로이드)' : '단축어 자동화 만들기', home: '홈 화면에 추가',
    native: '은행·카드 알림 읽기', apk: '안드로이드 앱 받기', capture: '캡처로 넣기', sample: '문자 붙여넣기 · 인식 시험', backup: '백업 · 내보내기', logs: '최근 받은 알림',
  };

  function renderSettings() {
    const st = S.settings;
    if (setSub && SUBS[setSub]) {
      $('#tab-settings').innerHTML = `<div class="subbar"><button class="back" data-back>‹ 설정</button></div>
        <h2 class="subtitle">${SUBS[setSub]}</h2>${subPage(setSub)}`;
      return;
    }
    const unknown = S.logs.filter(l => l.result === '인식 안 됨').length;
    $('#tab-settings').innerHTML = `
      <h2 class="bigtitle">설정</h2>
      <button class="group hero" data-sub="${NATIVE ? 'native' : 'sheet'}"><span class="ic big" style="background:var(--green)">📒</span>
        <span class="lbl"><b>알림가계부</b><span class="s">${NATIVE ? (NATIVE.listenerEnabled() ? '알림 읽는 중' : '알림 읽기 권한이 필요해요') : st.url ? '구글 시트 연결됨' : '구글 시트 연결이 필요해요'}${st.push ? ' · 카드 알림 켜짐' : ''}</span></span>
        <span class="chev">›</span></button>
      ${group('기본', [
        row('name', '👤', '#5B8DEF', '내 이름', st.myName || '없음'),
        row('accounts', '🏦', '#2F6FED', '가계부에 적을 통장', (st.accounts || []).length ? st.accounts.map(t => '끝 ' + t).join(', ') : '모든 통장'),
        row('cycle', '📅', '#E5534B', '카드 결제기간', `매달 ${cycleDay()}일부터`),
        row('cats', '🏷️', '#F2A33A', '카테고리', `${catNames('EXPENSE').length + catNames('INCOME').length}개`),
        row('onnuri', '🎟️', '#E8743B', '온누리상품권 할인율', `${rateVal('onnuriRate')}%`),
      ])}
      ${NATIVE ? group('알림 · 연결', [
        row('native', '📲', '#7A5AF8', '은행·카드 알림 읽기', NATIVE.listenerEnabled() ? '켜짐' : '꺼짐 (눌러서 켜기)'),
        row('push', '🔔', '#E5534B', '카드 결제 알림', st.push ? '켜짐' : '꺼짐'),
        row('sheet', '📄', '#34A853', '구글 시트 (예전 기록 가져오기)', st.url ? '연결됨' : '안 씀'),
      ]) : group('알림 · 연결', [
        row('push', '🔔', '#E5534B', '카드 결제 알림', st.push ? '켜짐' : '꺼짐'),
        row('sheet', '📄', '#34A853', '구글 시트 연결', st.url ? '연결됨' : '안 됨'),
        row('shortcut', '⚡', '#7A5AF8', IS_ANDROID ? '알림 자동 기록 (안드로이드)' : '단축어 자동화 만들기'),
        row('home', '📱', '#8A8F98', '홈 화면에 추가'),
      ])}
      ${group('데이터', [
        row('logs', '📨', '#5B8DEF', '최근 받은 알림', unknown ? `인식 안 됨 ${unknown}` : `${S.logs.length}개`),
        row('capture', '📸', '#5E5CE6', '캡처로 넣기'),
        row('sample', '🧪', '#2FB5A3', '문자 붙여넣기 · 인식 시험'),
        row('backup', '💾', '#8A8F98', '백업 · 내보내기'),
      ])}
      ${group('정보', [`<div class="srow static"><span class="ic" style="background:#8A8F98">ℹ️</span><span class="lbl">버전</span><span class="val">${APP_VERSION}</span></div>`])}`;
  }

  function subPage(k) {
    const st = S.settings;
    const fmt = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    switch (k) {
      case 'name': return `<div class="group pad"><input id="myName" placeholder="예: 홍길동" value="${esc(st.myName)}"></div>
        <div class="foot">은행 입금 알림에 보낸 사람이 내 이름이면 수입이 아니라 <b>이체</b>(내 계좌끼리 옮긴 돈)로 넣어요.</div>`;
      case 'accounts': {
        const list = st.accounts || [];
        const rows = seenAccounts().map(([t, n]) => `<label class="row2"><span>끝자리 <b>${t}</b>${n ? ` <span class="s">(${n}개)</span>` : ''}</span>
          <input type="checkbox" class="acctck" value="${t}" ${list.includes(t) ? 'checked' : ''}></label>`).join('');
        return `<div class="group pad">${rows || '<div class="s">아직 통장 알림이 없어요</div>'}
          <div class="row2"><input id="acctIn" inputmode="numeric" maxlength="4" placeholder="끝 4자리 직접 넣기"><button class="btn line" data-acctadd>추가</button></div></div>
        <div class="foot">은행 입출금 알림의 <b>계좌 끝 4자리</b>를 보고, 체크한 통장 것만 가계부에 적어요. 다른 통장 알림은 안 적고, 이미 들어간 것도 빠져요.<br>
        아무것도 체크 안 하면 모든 통장을 적어요. 카드 결제 알림은 상관없이 적어요.<br>
        광주은행 통장도 적으려면 그 통장 끝 4자리도 체크하세요.</div>`;
      }
      case 'cycle': return `<div class="group pad"><div class="row2"><span>매달 시작일</span>
          <span><input id="cycleDay" type="number" inputmode="numeric" min="1" max="28" value="${cycleDay()}" class="num"> 일</span></div></div>
        <div class="foot">카드 탭과 카드 알림의 누적은 매달 이 날부터 다음 달 전날까지예요. (예: 8 → 8일 ~ 다음 달 7일)</div>`;
      case 'onnuri': return `<div class="group pad"><div class="row2"><span>온누리상품권</span>
          <span><input id="onnuriRate" type="number" inputmode="decimal" min="0" max="50" step="0.5" value="${rateVal('onnuriRate')}" class="num"> %</span></div>
          </div>
        <div class="foot">온누리상품권으로 결제한 돈은 이 비율만큼 깎아서 실제로 낸 돈으로 넣어요. (예: 10 → 1만 원 결제는 9,000원)
          충전할 때 통장에서 나간 돈은 지출이 아니라 이체로 넣어요. 할인이 없으면 0으로 두세요.<br>
          광주상생카드는 쓸 때 할인이 없어서 쓴 돈 그대로 넣고, 나중에 들어오는 캐시백은 수입(환급·이자)으로 넣어요.</div>`;
      case 'cats': return catPage();
      case 'native': {
        const on = NATIVE.listenerEnabled(), bat = NATIVE.batteryOk();
        return `<div class="group pad"><div class="row2"><span>알림 읽기 권한</span><b class="${on ? 'ok' : ''}">${on ? '켜짐' : '꺼짐'}</b></div>
            ${on ? '' : '<button class="btn" id="nListen">권한 켜러 가기</button>'}
            <div class="row2"><span>배터리 제한 없음</span><b class="${bat ? 'ok' : ''}">${bat ? '됨' : '안 됨'}</b></div>
            ${bat ? '' : '<button class="btn line" id="nBattery">배터리 제한 풀기</button>'}</div>
          <div class="foot">은행·카드·페이 앱과 문자 앱의 알림 중 <b>금액(○○원)과 승인·결제·입금·출금 같은 말이 있는 것만</b> 가계부에 넣어요.
            알림은 이 휴대폰 안에만 저장되고 어디에도 보내지 않아요.</div>
          <div class="foot">매일 한 번 휴대폰 <b>다운로드 폴더</b>에 <b>가계부_자동백업.json</b>을 남겨요. 앱을 지웠다 다시 깔았을 때 설정 → 백업 · 내보내기 → <b>백업 불러오기</b>로 되살릴 수 있어요.</div>
          <div class="gtitle">처음 한 번</div>
          <div class="group pad"><ol class="steps">
            <li><b>권한 켜러 가기</b> → 목록에서 <b>가계부</b> 켜기 → 허용 (막히면 아래 참고)</li>
            <li><b>배터리 제한 풀기</b> → 허용 (안 하면 가끔 알림을 놓쳐요)</li>
            <li>은행·카드 앱의 <b>푸시 알림은 켜 두기</b>. 알림을 읽는 방식이에요.</li>
            <li>결제 한 번 해 보고 설정 → <b>최근 받은 알림</b>에서 확인</li></ol></div>
          <div class="foot">권한 화면에서 "제한된 설정"이라고 막히면: 휴대폰 설정 → 애플리케이션 → 가계부 → 오른쪽 위 <b>⋮</b> → <b>제한된 설정 허용</b> 후 다시 해 보세요.</div>
          <div class="foot">앱 버전 ${esc(NATIVE.version())}</div>`;
      }
      case 'apk': return `<div class="group pad"><div class="sub">안드로이드에서는 가계부 앱이 은행·카드 알림을 <b>직접 읽어서</b> 바로 넣어요.
          MacroDroid도, 구글 시트도 필요 없어요.</div>
          <a class="btn" href="${APK_URL}">가계부 앱(APK) 받기</a></div>
        <div class="gtitle">설치</div>
        <div class="group pad"><ol class="steps">
          <li>위 버튼 → 다운로드가 끝나면 <b>열기</b></li>
          <li>"출처를 알 수 없는 앱" 안내가 나오면 <b>설정 → 이 출처 허용</b> → 뒤로 → <b>설치</b></li>
          <li>Play 프로텍트 경고가 나오면 <b>무시하고 설치</b> (Play 스토어에 안 올린 앱이라 나와요)</li>
          <li>가계부 앱을 열고 설정 → <b>은행·카드 알림 읽기</b> 안내대로 권한 켜기</li></ol></div>
        <div class="foot">이 크롬 가계부에 있는 내역을 옮기려면: 여기서 설정 → 백업 · 내보내기 → <b>백업 파일 저장</b> → 앱에서 <b>백업 불러오기</b>.</div>`;
      case 'push': return `<div class="group pad"><div class="row2"><span>카드 결제 알림</span><b class="${st.push ? 'ok' : ''}">${st.push ? '켜짐' : '꺼짐'}</b></div>
          ${st.push ? '<button class="btn" id="testPush">시험 알림 보내기</button><button class="btn line" id="pushOff">알림 끄기</button>'
            : '<button class="btn" id="pushOn">알림 켜기</button>'}</div>
        <div class="foot">카드를 쓰면 "💳 신한카드 15,100원 · GS25 / 이번 결제기간 누적 120,600원" 알림이 와요. 홈 화면에 추가한 앱에서 켜야 해요.</div>
        <div class="foot">시트 코드를 바꿨다면: script.google.com 에서 <b>setup ▶ 실행</b> → 권한 허용 →
          <b>배포 → 배포 관리 → ✏️ → 새 버전 → 배포</b> (주소는 그대로).</div>`;
      case 'sheet': return `<div class="group pad">
          <input id="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(st.url)}">
          <div class="sub">토큰 (휴대폰을 바꿨다면 예전 휴대폰의 토큰을 넣으세요)</div>
          <input id="tokIn" value="${esc(st.token)}" autocomplete="off" autocapitalize="off" spellcheck="false">
          <button class="btn" id="testUrl">연결 확인</button> <button class="btn line" id="copyScript">시트 코드 복사</button></div>
        <div class="foot">${st.url ? '<span class="ok">✓ 연결됨</span> · ' : ''}시트 코드에는 이 기기만 아는 비밀 토큰이 들어 있어서, 주소를 알아도 남이 읽거나 쓸 수 없어요.</div>
        <div class="gtitle">처음 만드는 방법</div>
        <div class="group pad"><ol class="steps">
          <li><b>시트 코드 복사</b>를 누릅니다.</li>
          <li><b>script.google.com</b> → 새 프로젝트 (휴대폰이면 <b>데스크톱 사이트 요청</b>, 컴퓨터가 더 쉬워요).</li>
          <li>원래 코드를 지우고 붙여넣고 저장 → 함수 목록에서 <b>setup ▶ 실행</b> → 권한 허용.</li>
          <li><b>배포 → 새 배포 → 웹 앱</b>, 실행 계정 <b>나</b>, 액세스 <b>모든 사용자</b> → 배포.</li>
          <li>나온 웹 앱 URL을 위 칸에 붙여넣고 <b>연결 확인</b>.</li></ol></div>`;
      case 'shortcut': if (IS_ANDROID) return androidAuto(st); return `<div class="gtitle">복사해서 쓰는 값</div>
        <div class="group pad"><div class="sub">시트 주소 (URL 칸)</div>${copyBox('cUrl', st.url || '(구글 시트 연결을 먼저 하세요)')}
          <div class="sub">토큰 (token 칸)</div>${copyBox('cTok', st.token)}</div>
        <div class="gtitle">앱 알림 자동화 (은행·카드 앱마다 하나씩)</div>
        <div class="group pad"><ol class="steps">
          <li><b>단축어 → 자동화 → +</b> → <b>앱</b> 알림 수신 → 은행·카드 앱 고르기 → 즉시 실행</li>
          <li>동작 <b>URL</b> → 위 시트 주소 붙여넣기</li>
          <li>동작 <b>URL 콘텐츠 가져오기</b> → 메소드 <b>POST</b>, 본문 <b>JSON</b></li>
          <li>필드 <code>token</code> = 토큰, <code>text</code> = <b>단축어 입력</b>(변수), <code>sender</code> = 앱 이름 (예: 신한카드)</li>
          <li>자동화의 <b>알리기</b>는 끄기</li></ol></div>
        <div class="foot">문자로 받는 은행·카드는 <b>메시지</b> 자동화에 "내용 포함: 신한"처럼 넣고 같은 동작을 쓰면 돼요 (sender 필드는 없어도 돼요).</div>`;
      case 'home': if (IS_ANDROID) return `<div class="group pad"><div class="sub">크롬에서 이 페이지를 열고 오른쪽 위 <b>⋮ → 홈 화면에 추가</b>(또는 <b>앱 설치</b>).
        홈 화면 아이콘으로 열면 앱처럼 쓸 수 있어요.</div></div>`;
        return `<div class="group pad"><div class="sub">사파리에서 이 페이지를 열고 아래 <b>공유(□↑) → 홈 화면에 추가</b>.
        홈 화면 아이콘으로 열어야 데이터가 지워지지 않고, 알림도 받을 수 있어요.</div></div>`;
      case 'capture': return `<div class="foot">카드 앱의 이용내역·할부 내역(명세서), 결제 완료 화면을 캡처해서 넣으면 금액·날짜·가게·할부를 찾아 줘요.
          넣기 전에 한 번 보여 주니까 고치거나 뺄 수 있어요.</div>
        <div class="group pad"><label class="btn capbtn">📸 사진 고르기 (여러 장 가능)<input type="file" class="capfile" accept="image/*" multiple hidden></label>
          <div class="sub">휴대폰 안에서 바로 읽어요. 사진은 어디에도 올라가지 않아요. 처음 한 번은 읽기 파일(약 5MB)을 받느라 조금 걸려요.
            전체 화면 오른쪽 아래 <b>＋</b> → <b>캡처 사진으로 넣기</b>로도 할 수 있어요.</div></div>
        ${IS_ANDROID ? '' : `<div class="group pad"><b>단축어로 보내기 (사진 앱에서 공유)</b><ol class="steps">
          <li>단축어 앱 → <b>＋</b> 새 단축어 → 이름 <b>가계부 캡처</b></li>
          <li>아래 ⓘ → <b>공유 시트에서 보기</b> 켜기 (받을 것: 이미지)</li>
          <li>동작 <b>이미지에서 텍스트 추출</b> 추가 (이미지: 단축어 입력)</li>
          <li>동작 <b>URL</b> 추가 → 시트 주소 붙여넣기</li>
          <li>동작 <b>URL 콘텐츠 가져오기</b> → POST, JSON<br>
            token: 토큰 · text: <b>추출된 텍스트</b>(변수) · sender: <b>캡처</b></li>
          <li>사진 앱에서 캡처 → 공유 → <b>가계부 캡처</b>. 가계부를 열면 확인 창이 떠요.</li></ol></div>`}
        <div class="group pad"><b>또는 글자 붙여넣기</b>
          <div class="sub">사진 앱에서 캡처를 열고 글자를 길게 눌러 <b>모두 선택 → 복사</b>한 뒤 여기에 붙여넣어요.</div>
          <textarea id="capText" placeholder="여기에 붙여넣기"></textarea>
          <button class="btn" id="capFind">내역 찾기</button></div>`;
      case 'sample': return `<div class="group pad"><textarea id="sample" placeholder="[Web발신]&#10;신한카드(1234)승인 …"></textarea>
        <div id="sampleOut" class="sub"></div></div>
        <div class="foot">은행·카드 문자나 알림 내용을 붙여넣으면 어떻게 읽히는지 보고 바로 넣을 수 있어요.</div>`;
      case 'backup': return `<div class="group">
          <button class="srow" id="csv"><span class="lbl">엑셀(CSV)로 내보내기</span><span class="chev">›</span></button>
          <button class="srow" id="backup"><span class="lbl">백업 파일 저장</span><span class="chev">›</span></button>
          <label class="srow"><span class="lbl">백업 불러오기</span><span class="chev">›</span><input type="file" id="restore" accept=".json,application/json" hidden></label></div>
        <div class="group"><button class="srow danger" id="rebuild"><span class="lbl">시트에서 처음부터 다시 불러오기</span></button></div>
        <div class="foot">휴대폰을 바꾸거나 데이터가 지워졌을 때, 시트에 쌓인 알림으로 다시 만들어요. 직접 고친 내용은 사라져요.</div>`;
      case 'logs': return `<div class="foot">'인식 안 됨'이 있으면 그 내용을 알려 주세요. 읽을 수 있게 고칠게요.</div>
        <div class="group pad">${S.logs.slice(0, 100).map(l => `<div class="log"><div class="h"><span>${fmt(l.time)} ${esc(l.sender || '')}</span>
          <span class="${l.result === '인식 안 됨' ? 'bad' : 'good'}">${esc(l.result)}</span></div>${esc(l.text).slice(0, 300)}</div>`).join('') || '<div class="sub">아직 없어요.</div>'}</div>`;
    }
    return '';
  }

  function catPage() {
    const mine = myCats(catKind);
    const base = (catKind === 'INCOME' ? C.INCOME_CATS : C.EXPENSE_CATS);
    return `<div class="seg"><button data-catkind="EXPENSE" class="${catKind === 'EXPENSE' ? 'on' : ''}">지출</button>
        <button data-catkind="INCOME" class="${catKind === 'INCOME' ? 'on' : ''}">수입</button></div>
      <div class="gtitle">내가 만든 카테고리</div>
      <div class="group">${mine.map(c => `<div class="srow static"><span class="ic plain">${esc(c.emoji || '🏷️')}</span>
          <span class="lbl">${esc(c.name)}${(c.keys || []).length ? `<span class="s">자동: ${esc(c.keys.join(', '))}</span>` : ''}</span>
          <button class="del" data-catdel="${esc(c.name)}">삭제</button></div>`).join('') || '<div class="srow static"><span class="lbl sub">아직 없어요</span></div>'}</div>
      <div class="gtitle">새 카테고리</div>
      <div class="group pad">
        <div class="row2" style="gap:8px"><input id="catEmoji" placeholder="🎷" maxlength="4" style="width:64px;text-align:center">
          <input id="catName" placeholder="이름 (예: 레슨비)" maxlength="12"></div>
        <input id="catKeys" placeholder="자동 분류할 가게 이름 (쉼표로 여러 개)" style="margin-top:8px">
        <button class="btn" id="catAdd">추가</button></div>
      <div class="foot">가게 이름에 그 글자가 들어가면 자동으로 이 카테고리로 들어가요. 비워 두면, 내역을 눌러 한 번 고친 가게부터 기억해요.</div>
      <div class="gtitle">기본 카테고리</div>
      <div class="group">${base.map(n => `<div class="srow static"><span class="ic plain">${catEmoji(n)}</span><span class="lbl">${esc(n)}</span></div>`).join('')}</div>`;
  }

  function addCategory() {
    const name = $('#catName').value.trim().slice(0, 12);
    if (!name) { toast('이름을 넣어 주세요'); return; }
    if (catNames(catKind).includes(name) || name === '이체') { toast('이미 있는 이름이에요'); return; }
    const emo = $('#catEmoji').value.trim() || '🏷️';
    const keys = $('#catKeys').value.split(/[,，]/).map(x => x.trim()).filter(Boolean);
    S.settings.cats = [...(S.settings.cats || []), { kind: catKind, name, emoji: emo, keys }];
    let n = 0;
    if (keys.length) for (const x of S.entries) {
      if (x.catSet || x.kind !== catKind || x.category !== '기타') continue;
      const c = guess(x.counterparty, x.kind, x.institution);
      if (c !== x.category) { x.category = c; n++; }
    }
    save(); render(); toast(`'${name}' 카테고리를 만들었어요` + (n ? ` · ${n}건 옮김` : ''));
  }
  function deleteCategory(name) {
    const used = S.entries.filter(x => x.category === name).length;
    if (!confirm(`'${name}' 카테고리를 지울까요?` + (used ? ` 이 카테고리의 내역 ${used}건은 '기타'로 바뀌어요.` : ''))) return;
    S.settings.cats = (S.settings.cats || []).filter(c => !(c.name === name && c.kind === catKind));
    for (const x of S.entries) if (x.category === name) x.category = '기타';
    for (const k of Object.keys(S.catMemo)) if (S.catMemo[k] === name) delete S.catMemo[k];
    save(); render();
  }

  // ---------- 대화상자 ----------
  function chips(name, options, selected) {
    return `<div class="chips" data-name="${name}">${options.map(o =>
      `<button type="button" class="chip ${o.value === selected ? 'on' : ''}" data-value="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div>`;
  }
  function catNames(kind) {
    const base = (kind === 'INCOME' ? C.INCOME_CATS : C.EXPENSE_CATS).filter(c => c !== '기타');
    return [...base, ...myCats(kind === 'INCOME' ? 'INCOME' : 'EXPENSE').map(c => c.name), '기타'];
  }
  const catOptions = kind => catNames(kind).map(c => ({ value: c, label: c }));
  const kindOptions = withTransfer => ['EXPENSE', 'INCOME', 'TRANSFER'].filter(k => withTransfer || k !== 'TRANSFER')
    .map(k => ({ value: k, label: KIND_LABEL[k] }));

  function openDialog(html, onSubmit, onClick) {
    const dlg = $('#dlg'), form = $('#dlgForm');
    form.innerHTML = html;
    form.onclick = ev => {
      const chip = ev.target.closest('.chip');
      if (chip) {
        const box = chip.parentElement;
        box.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === chip));
        if (box.dataset.name === 'kind') {
          const cat = form.querySelector('[data-cat]');
          const k = chip.dataset.value;
          cat.innerHTML = k === 'TRANSFER' ? '<div class="sub">이체는 수입·지출 합계에 넣지 않아요 (내 계좌끼리 옮긴 돈, 적금 등).</div>'
            : `<label>카테고리</label>${chips('category', catOptions(k), guess(form.querySelector('[name=cp]').value, k))}`;
        }
        return;
      }
      const act = ev.target.closest('[data-act]');
      if (act) { ev.preventDefault(); if (onClick(act.dataset.act, act.dataset) !== false) dlg.close(); }
    };
    form.onsubmit = ev => {
      if (ev.submitter && ev.submitter.value === 'cancel') return;
      ev.preventDefault();
      const val = n => { const el = form.querySelector(`[data-name=${n}] .on`); return el ? el.dataset.value : null; };
      if (onSubmit(form, val) !== false) dlg.close();
    };
    dlg.showModal();
  }

  function editDialog(e) {
    const partner = e.pairId != null ? get(e.pairId) : null;
    const dups = S.entries.filter(x => x.dupOf === e.id);
    const d = new Date(e.time);
    const kakaoNote = needsNote(e);
    const html = `<h2>${e.manual ? '직접 넣은 내역' : esc(e.institution) + ' 문자'}</h2>
      ${kakaoNote ? '<div class="card warn" style="margin:8px 0">✏️ 카카오페이로 쓴 돈이에요. 무엇에 썼는지 <b>내용</b>에 적고 <b>카테고리</b>를 골라 주세요.</div>' : ''}
      <div class="sub">${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</div>
      <div><label>금액</label><input name="amount" inputmode="numeric" value="${e.amount}"></div>
      <div><label>내용 (가맹점·보낸 사람)</label><input name="cp" ${kakaoNote ? 'placeholder="예: 점심 김밥, 친구 생일 선물"' : ''}
        value="${esc(kakaoNote && /^카카오\s*페이$/.test(e.counterparty || '') ? '' : (e.counterparty || ''))}"></div>
      <div><label>메모</label><input name="memo" value="${esc(e.memo || '')}"></div>
      ${cardTx(e) && e.direction === 'OUT' ? `<div><label>할부 개월 (일시불이면 비워 두기)</label>
        <input name="instn" inputmode="numeric" placeholder="예: 6" value="${instOf(e) || ''}"></div>` : ''}
      <div><label>구분</label>${chips('kind', e.direction === 'IN' && !e.isCancel
        ? kindOptions(true).map(o => o.value === 'EXPENSE' ? { value: 'EXPENSE', label: '더치페이·돌려받음' } : o) : kindOptions(true), e.kind)}
        ${e.direction === 'IN' ? '<div class="sub">더치페이·돌려받음: 수입이 아니라 그 카테고리 <b>지출에서 빼요</b> (예: 식비 4만 원 내고 2만 원 받으면 식비 2만 원)</div>' : ''}</div>
      <div data-cat>${e.kind === 'TRANSFER' ? '<div class="sub">이체는 수입·지출 합계에 넣지 않아요 (내 계좌끼리 옮긴 돈, 적금 등).</div>'
        : `<label>카테고리</label>${chips('category', catOptions(e.kind), e.category)}`}</div>
      ${partner ? `<hr><div>🔁 이체 짝: ${esc(partner.institution)} ${partner.direction === 'IN' ? '+' : '-'}${won(partner.amount)}</div>
        <button class="btn line" data-act="unpair">이체 아님 (짝 풀기)</button>` : ''}
      ${dups.length ? `<hr><b>같은 거래로 보고 합친 문자</b>${dups.map(x =>
        `<div class="row2"><span>${esc(x.institution)} ${won(x.amount)}</span><button class="btn line" data-act="separate" data-id="${x.id}">따로 떼기</button></div>`).join('')}` : ''}
      ${e.pairId == null && !dups.length ? `<details><summary class="sub">금액 나누기 (레슨비 + 더치페이처럼 섞였을 때)</summary>
        <div class="row2"><input name="splitAmt" inputmode="numeric" placeholder="떼어 낼 금액 (예: 20000)"><button type="button" class="btn line" data-act="split">나누기</button></div>
        <div class="sub">떼어 낸 금액은 따로 한 건이 되고, 바로 그 건의 구분·카테고리를 고를 수 있어요. 이 건은 나머지 금액이 돼요.</div></details>` : ''}
      ${e.raw ? `<details><summary class="sub">원래 문자 보기</summary><div class="raw">${esc(e.raw)}</div></details>` : ''}
      <div class="actions"><button value="cancel" formnovalidate>닫기</button><button value="ok">저장</button></div>
      <div class="delrow"><button type="button" class="dellink" data-act="delete">이 내역 삭제</button></div>`;
    openDialog(html, (form, val) => {
      const amount = parseInt(form.amount.value.replace(/\D/g, ''), 10);
      if (!amount) { toast('금액을 확인하세요'); return false; }
      const kind = val('kind') || e.kind;
      if (kind !== e.kind) e.kindSet = true;
      if (e.kind === 'TRANSFER' && kind !== 'TRANSFER' && e.pairId != null) unpair(e.id);
      const before = e.category, beforeCp = e.counterparty;
      if (form.instn) {
        const n = parseInt(form.instn.value.replace(/\D/g, ''), 10) || 0;
        if (n !== instOf(e)) { e.installment = n >= 2 && n <= 60 ? n : 0; e.instSet = true; }
      }
      Object.assign(e, { amount, counterparty: form.cp.value.trim(), memo: form.memo.value.trim(), kind,
        category: kind === 'TRANSFER' ? '이체' : (val('category') || e.category) });
      if (kakaoNote && !e.counterparty) e.counterparty = '카카오페이';
      if (isKakao(e)) e.noted = true;      // 카카오페이는 건마다 직접 적으니 다른 내역에 퍼뜨리지 않는다
      else if (kind !== 'TRANSFER' && e.counterparty && (e.category !== before || e.counterparty !== beforeCp)) {
        e.catSet = true;
        const n = learn(e, beforeCp);
        toast(`앞으로 '${e.counterparty}'은(는) ${e.category}(으)로 넣을게요` + (n ? ` · ${n}건 같이 바꿈` : ''));
      }
      save(); render();
    }, (act, data) => {
      if (act === 'unpair') unpair(e.id);
      else if (act === 'separate') { const x = get(Number(data.id)); if (x) x.dupOf = null; }
      else if (act === 'delete') { if (!confirm('이 내역을 삭제할까요?')) return false; remove(e.id); }
      else if (act === 'split') {
        const f = $('#dlgForm'), part = parseInt((f.splitAmt.value || '').replace(/\D/g, ''), 10);
        if (!part || part >= e.amount) { toast(`0보다 크고 ${won(e.amount)}보다 작게 넣어 주세요`); return false; }
        const ne = Object.assign({}, e, { id: S.nextId++, amount: part, raw: null, manual: true, splitOf: e.id, memo: '나눈 금액',
          dupOf: null, pairId: null, face: null, balance: null, catSet: true, kindSet: true });
        e.amount -= part; e.kindSet = true;
        S.entries.push(ne);
        save(); render(); setTimeout(() => editDialog(ne), 0);
        toast(`${won(part)}을(를) 따로 뗐어요. 구분·카테고리를 골라 주세요`);
        return;
      }
      save(); render();
    });
  }

  function addManual({ time, amount, cp, inst, n, kind, category, memo }) {
    kind = kind || 'EXPENSE';
    if (kind === 'EXPENSE' && C.cardName(inst)) inst = C.cardName(inst);
    const isCard = kind === 'EXPENSE' && (n >= 2 || /카드/.test(inst));
    const e = {
      id: S.nextId++, time, amount, direction: kind === 'INCOME' ? 'IN' : 'OUT',
      institution: inst || '현금', instType: isCard ? 'CARD' : 'UNKNOWN',
      installment: isCard && n >= 2 && n <= 60 ? n : 0, instSet: isCard, accountHint: null, counterparty: cp,
      balance: null, isCancel: false, category: category || guess(cp, kind), memo: memo || '',
      kind, dupOf: null, pairId: null, manual: true, raw: null,
    };
    S.entries.push(e);
    return e;
  }

  // 캡처에서 찾은 내역 확인: 이미 있는 것 같은 건 체크를 빼 둔다
  // 앱 안에서 사진 글자 읽기 (Tesseract, 파일은 ocr/ 폴더에 같이 올라가 있음. 처음 한 번 약 5MB 받음)
  let ocrWorker = null;
  function loadScript(src) {
    return new Promise((ok, bad) => { const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = () => bad(new Error('파일을 못 받았어요')); document.head.appendChild(el); });
  }
  function busy(msg) { const t = $('#toast'); clearTimeout(toastTimer); t.textContent = msg; t.classList.add('show'); }
  async function ocrImages(files) {
    if (!window.Tesseract) await loadScript('ocr/tesseract.min.js');
    const base = new URL('ocr/', location.href).href;
    let label = '';
    if (!ocrWorker) {
      busy('글자 읽기 준비 중… (처음 한 번은 조금 걸려요)');
      ocrWorker = await Tesseract.createWorker('kor', 1, {
        workerPath: base + 'worker.min.js', corePath: base, langPath: base, gzip: true,
        logger: m => { if (m.status === 'recognizing text') busy(`${label} 글자 읽는 중… ${Math.round(m.progress * 100)}%`); },
      });
    }
    const out = [];
    for (let i = 0; i < files.length; i++) {
      label = files.length > 1 ? `${i + 1}/${files.length}장` : '';
      busy(`${label} 글자 읽는 중…`);
      const { data } = await ocrWorker.recognize(files[i]);
      out.push({ time: Date.now(), text: data.text });
    }
    return out;
  }
  async function captureFromFiles(files) {
    if (!files || !files.length) return;
    if ($('#dlg').open) $('#dlg').close();
    try {
      const texts = await ocrImages([...files]);
      $('#toast').classList.remove('show');
      captureDialog(texts);
    } catch (e) {
      toast('사진 글자를 못 읽었어요: ' + (e && e.message || e));
    }
  }

  function captureDialog(pasted) {
    const texts = Array.isArray(pasted) ? pasted : pasted ? [{ time: Date.now(), text: pasted }] : (S.captures || []);
    const items = [];
    for (const c of texts) for (const it of C.parseCapture(c.text, c.time)) items.push(Object.assign({}, it, { time: it.time || c.time }));
    // 목록 캡처(어림 금액)와 상세 캡처(정확한 거래금액)에 같은 건이 있으면 정확한 쪽만 남긴다
    const sameDay = (a, b) => new Date(a.time).toDateString() === new Date(b.time).toDateString();
    const close = (a, b) => Math.abs(a.amount - b.amount) <= Math.max(1000, b.amount * 0.01);
    for (let i = items.length - 1; i >= 0; i--) {
      const a = items[i];
      const better = b => (a.monthly && !b.monthly) || (!a.monthly === !b.monthly && items.indexOf(b) < i);   // 정확한 쪽, 같으면 먼저 나온 쪽
      if (items.some((b, j) => j !== i && sameDay(a, b) && close(a, b) && better(b))) items.splice(i, 1);
    }
    const isoOf = t => { const d = new Date(t); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
    const exists = it => S.entries.some(e => e.dupOf == null && Math.abs(e.time - it.time) < 2 * 86400000 &&
      Math.abs(e.amount - it.amount) <= Math.max(1000, it.amount * 0.01));
    const lastInst = S.settings.capInst || '';
    const body = items.length ? items.map((it, k) => {
      const dup = exists(it), skip = dup || it.cancel;
      return `<div class="capitem${skip ? ' off' : ''}" data-k="${k}">
        <label class="capchk"><input type="checkbox" name="use${k}" ${skip ? '' : 'checked'}> 넣기
          ${dup ? '<span class="sub">· 이미 있는 것 같아요</span>' : it.cancel ? '<span class="sub">· 취소 내역</span>' : ''}</label>
        <div class="capgrid">
          <input type="date" name="d${k}" value="${isoOf(it.time)}">
          <input name="a${k}" inputmode="numeric" value="${it.amount}">
          <input name="c${k}" placeholder="가게·내용" value="${esc(it.counterparty || '')}">
          <input name="i${k}" placeholder="결제 수단 (예: 신한카드)" value="${esc(it.institution || lastInst)}">
          <input name="n${k}" inputmode="numeric" placeholder="할부 개월" value="${it.installment || ''}">
        </div>
        ${it.monthly ? `<div class="sub">명세서에 보이는 건 이번 달 낼 돈 ${won(it.monthly)}이라 × ${it.installment}개월로 전체 금액을 어림했어요. 상세 화면의 <b>거래금액</b>으로 고치면 정확해요.</div>` : ''}
        ${it.dateGuess ? `<div class="sub">${it.round}회차라서 산 날을 ${new Date(it.time).getMonth() + 1}월쯤으로 어림했어요. 정확한 날짜로 고쳐 주세요.</div>` : ''}
      </div>`;
    }).join('') : '<div class="sub">금액을 못 찾았어요. 캡처에 금액(원)이 보이는지 확인해 주세요.</div>';
    const html = `<h2>📸 캡처에서 찾은 내역 ${items.length}건</h2>
      <div class="sub">날짜 · 금액 · 가게 · 결제 수단 · 할부 개월을 확인하고 넣을 것만 체크하세요.</div>
      ${body}
      ${pasted ? '' : '<button class="btn line" data-act="discard">이 캡처 버리기</button>'}
      <div class="actions"><button value="cancel" formnovalidate>${pasted ? '닫기' : '나중에'}</button><button value="ok">넣기</button></div>`;
    openDialog(html, form => {
      let n = 0;
      items.forEach((it, k) => {
        if (!form['use' + k].checked) return;
        const amount = parseInt(form['a' + k].value.replace(/\D/g, ''), 10);
        if (!amount) return;
        const [y, m, d] = form['d' + k].value.split('-').map(Number);
        if (form['i' + k].value.trim()) S.settings.capInst = form['i' + k].value.trim();
        addManual({ time: y ? new Date(y, m - 1, d, 12).getTime() : it.time, amount, cp: form['c' + k].value.trim(),
          inst: form['i' + k].value.trim() || '카드', n: parseInt(form['n' + k].value.replace(/\D/g, ''), 10) || 0, memo: '캡처' });
        n++;
      });
      if (!pasted) S.captures = [];
      save(); render();
      toast(n ? `${n}건 넣었어요` : '넣은 내역이 없어요');
    }, act => {
      if (act === 'discard') { S.captures = []; save(); render(); toast('캡처를 버렸어요'); }
    });
  }

  function addDialog() {
    const today = new Date(); const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const html = `<h2>직접 넣기</h2>
      <label class="btn line capbtn">📸 캡처 사진으로 넣기<input type="file" class="capfile" accept="image/*" multiple hidden></label>
      <div><label>날짜</label><input type="date" name="date" value="${iso}"></div>
      <div><label>금액</label><input name="amount" inputmode="numeric" placeholder="0"></div>
      <div><label>내용</label><input name="cp"></div>
      <div><label>결제 수단 (카드면 카드 이름, 예: 신한카드)</label><input name="inst" value="현금"></div>
      <div><label>할부 개월 (카드 할부일 때만, 예: 6)</label><input name="instn" inputmode="numeric" placeholder="일시불이면 비워 두기"></div>
      <div><label>메모</label><input name="memo"></div>
      <div><label>구분</label>${chips('kind', kindOptions(false), 'EXPENSE')}</div>
      <div data-cat><label>카테고리</label>${chips('category', catOptions('EXPENSE'), '기타')}</div>
      <div class="actions"><button value="cancel" formnovalidate>취소</button><button value="ok">넣기</button></div>`;
    openDialog(html, (form, val) => {
      const amount = parseInt(form.amount.value.replace(/\D/g, ''), 10);
      if (!amount) { toast('금액을 넣어 주세요'); return false; }
      const kind = val('kind') || 'EXPENSE';
      const [y, m, d] = form.date.value.split('-').map(Number);
      const isToday = form.date.value === iso;
      const t = isToday ? Date.now() : new Date(y, m - 1, d, 12).getTime();
      addManual({ time: t, amount, cp: form.cp.value.trim(), inst: form.inst.value.trim() || '현금',
        n: parseInt(form.instn.value.replace(/\D/g, ''), 10) || 0, kind, category: val('category'), memo: form.memo.value.trim() });
      save(); render();
    }, () => {});
  }

  // ---------- 기타 ----------
  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function download(name, text, type) {
    if (NATIVE) { toast(NATIVE.saveFile(name, text, type)); return; }
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function stamp() { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; }

  function exportCsv() {
    const q = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    const rows = S.entries.filter(e => e.dupOf == null).sort((a, b) => a.time - b.time).map(e => {
      const d = new Date(e.time);
      return [`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
        KIND_LABEL[e.kind], e.direction === 'OUT' ? -e.amount : e.amount, e.counterparty || e.institution,
        e.category, e.institution, e.memo].map(q).join(',');
    });
    download(`가계부_${stamp()}.csv`, '﻿날짜,시간,구분,금액,내용,카테고리,계좌,메모\n' + rows.join('\n'), 'text/csv');
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('복사했어요'); }
    catch (e) { prompt('아래 내용을 길게 눌러 복사하세요', text); }
  }

  // ---------- 이벤트 ----------
  document.addEventListener('click', async ev => {
    const t = ev.target;
    const tabBtn = t.closest('#tabs button');
    if (tabBtn) { tab = tabBtn.dataset.tab; setSub = null; render(); window.scrollTo(0, 0); return; }
    const subBtn = t.closest('[data-sub]');
    if (subBtn) { setSub = subBtn.dataset.sub; render(); window.scrollTo(0, 0); return; }
    if (t.closest('[data-back]')) { setSub = null; render(); window.scrollTo(0, 0); return; }
    if (t.closest('[data-acctadd]')) {
      const v = ($('#acctIn').value || '').replace(/\D/g, '');
      if (v.length !== 4) { toast('끝 4자리 숫자를 넣어 주세요'); return; }
      setAccounts([...new Set([...(S.settings.accounts || []), v])]); return;
    }
    const lf = t.closest('[data-lf]');
    if (lf) { listF = lf.dataset.lf; localStorage.setItem('gagyebu.listf', listF); render(); return; }
    const ck = t.closest('[data-catkind]');
    if (ck) { catKind = ck.dataset.catkind; render(); return; }
    const cd = t.closest('[data-catdel]');
    if (cd) { deleteCategory(cd.dataset.catdel); return; }
    if (t.closest('[data-capreview]')) { captureDialog(); return; }
    const nb = t.closest('[data-note]');
    if (nb) { const e = get(Number(nb.dataset.note)); if (e) editDialog(e); return; }
    if (t.closest('#capFind')) {
      const txt = ($('#capText') || {}).value || '';
      if (!txt.trim()) { toast('캡처에서 복사한 글자를 붙여넣어 주세요'); return; }
      captureDialog(txt); return;
    }
    const go = t.closest('[data-go]');
    if (go) { tab = go.dataset.go; setSub = go.dataset.go === 'settings' ? (NATIVE ? 'native' : 'sheet') : null; render(); return; }
    const item = t.closest('.item');
    if (item) { const e = get(Number(item.dataset.id)); if (e) editDialog(e); return; }
    const cp = t.closest('[data-copy]');
    if (cp) { copyText($('#' + cp.dataset.copy).value); return; }

    const idEl = t.closest('#csv, #backup, #rebuild');
    switch (idEl ? idEl.id : t.id) {
      case 'catAdd': addCategory(); break;
      case 'prevMonth': if (tab === 'card') cycle = shift(cycle, -1); else month = shift(month, -1); render(); break;
      case 'nextMonth': if (tab === 'card') cycle = shift(cycle, 1); else month = shift(month, 1); render(); break;
      case 'syncBtn': sync({ loud: true }); break;
      case 'pushOn': enablePush(); break;
      case 'nListen': NATIVE.openListenerSettings(); break;
      case 'nBattery': NATIVE.openBattery(); break;
      case 'pushOff': disablePush(); break;
      case 'testPush': testPush(); break;
      case 'fab': addDialog(); break;
      case 'copyScript': {
        try {
          const src = await (await fetch('apps-script.gs', { cache: 'no-store' })).text();
          copyText(src.replace('__TOKEN__', S.settings.token));
        } catch (e) { toast('코드를 불러오지 못했어요. 인터넷 연결을 확인하세요.'); }
        break;
      }
      case 'testUrl': {
        const url = $('#url').value.trim();
        const tok = ($('#tokIn') && $('#tokIn').value.trim()) || S.settings.token;
        if (tok !== S.settings.token) { S.settings.token = tok; save(); }
        if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { toast('script.google.com 으로 시작하는 웹 앱 URL을 넣어 주세요'); break; }
        try {
          const res = await fetch(`${url}?token=${encodeURIComponent(S.settings.token)}&after=999999999`, { cache: 'no-store' });
          const body = await res.text();
          let j;
          try { j = JSON.parse(body); }
          catch (e) { toast(/<html|<!DOCTYPE/i.test(body) ? '주소가 틀렸거나 배포가 꺼져 있어요. 주소 끝이 /exec 인지 확인하세요' : '시트 응답을 읽지 못했어요'); break; }
          if (j.ok) { S.settings.url = url; save(); toast('연결됐어요!'); render(); sync({ loud: true }); }
          else toast(j.error === 'token' ? '토큰이 달라요. 코드를 다시 복사해 붙여넣고 "새 배포" 하세요.' : '오류: ' + j.error);
        } catch (e) { toast('연결 실패 (' + (e && e.message || e) + '). 인터넷 연결과 주소를 확인하세요'); }
        break;
      }
      case 'csv': exportCsv(); break;
      case 'backup': download(`가계부_백업_${stamp()}.json`, JSON.stringify(S), 'application/json'); break;
      case 'rebuild':
        if (!S.settings.url) { toast('먼저 시트를 연결하세요'); break; }
        if (!confirm('지금 기기의 내역을 지우고 시트의 문자로 처음부터 다시 만들까요? 직접 넣거나 고친 내용은 사라집니다.')) break;
        S.entries = []; S.seen = {}; S.logs = []; S.lastRow = 0; S.nextId = 1; save(); sync({ loud: true });
        break;
    }
  });

  document.addEventListener('change', ev => {
    if (ev.target.matches && ev.target.matches('.acctck')) {
      const v = ev.target.value, cur = S.settings.accounts || [];
      setAccounts(ev.target.checked ? [...new Set([...cur, v])] : cur.filter(x => x !== v)); return;
    }
    if (ev.target.matches && ev.target.matches('.capfile')) { const f = [...ev.target.files]; ev.target.value = ''; captureFromFiles(f); }
  });

  document.addEventListener('input', ev => {
    const t = ev.target;
    if (t.id === 'myName') { S.settings.myName = t.value.trim(); save(); }
    if (t.id === 'onnuriRate' || t.id === 'sangsaengRate') {
      const n = parseFloat(t.value);
      if (n >= 0 && n <= 50) { S.settings[t.id] = n; save(); }
    }
    if (t.id === 'cycleDay') {
      const n = parseInt(t.value, 10);
      if (n >= 1 && n <= 28) {
        S.settings.cycleDay = n; save();
        const d = new Date(); cycle = { y: d.getFullYear(), m: d.getMonth() };
        if (d.getDate() < n) cycle = shift(cycle, -1);
      }
    }
    if (t.id === 'sample') {
      const out = $('#sampleOut');
      const text = t.value.trim();
      if (!text) { out.innerHTML = ''; return; }
      const p = C.parse(text, '');
      out.innerHTML = p
        ? `${esc(p.institution)} · ${p.direction === 'IN' ? '들어옴 +' : '나감 -'}${won(p.amount)}${p.counterparty ? ' · ' + esc(p.counterparty) : ''}${p.isCancel ? ' · 취소' : ''}
           <br><button class="btn" id="addSample" type="button">가계부에 넣기</button>`
        : '인식 못 했어요 (금액·입금/출금/승인 같은 말과 [Web발신] 또는 은행/카드 이름이 필요해요)';
    }
  });

  document.addEventListener('click', ev => {
    if (ev.target.id !== 'addSample') return;
    const text = $('#sample').value.trim();
    const now = Date.now();
    // 글에 '12.26 09:07'처럼 날짜·시각이 있으면 그 시각으로 넣는다
    let time = now;
    const m = /(\d{1,2})[./](\d{1,2})\.?\s+(\d{1,2}):(\d{2})/.exec(text);
    if (m) {
      const d = new Date(new Date(now).getFullYear(), +m[1] - 1, +m[2], +m[3], +m[4]);
      if (d.getTime() > now + 86400000) d.setFullYear(d.getFullYear() - 1);
      if (!isNaN(d)) time = d.getTime();
    }
    const r = ingest(text, '', time, 'paste:' + now);
    save(); toast('→ ' + r); tab = 'list'; render();
  });

  document.addEventListener('change', async ev => {
    if (ev.target.id !== 'restore' || !ev.target.files[0]) return;
    try {
      const data = JSON.parse(await ev.target.files[0].text());
      if (!Array.isArray(data.entries)) throw new Error('형식');
      if (!confirm(`백업(내역 ${data.entries.length}건)으로 바꿀까요? 지금 기기의 내역은 사라집니다.`)) return;
      S = Object.assign(blank(), data); save(); toast('불러왔어요'); render();
    } catch (e) { toast('백업 파일이 아니에요'); }
  });

  document.addEventListener('visibilitychange', () => { if (!document.hidden) { sync(); if (NATIVE && tab === 'settings') render(); } });
  setInterval(() => { if (!document.hidden) sync(); }, 60000);
  if (NATIVE) setInterval(() => { if (!document.hidden) pullNative(); }, 4000);
  // 안드로이드 앱: 하루 한 번 다운로드 폴더에 자동 백업 (앱을 다시 깔아야 할 때 '백업 불러오기'로 되살림)
  function autoBackup() {
    if (!NATIVE || !NATIVE.autoBackup || !S.entries.length) return;
    const today = stamp();
    if (localStorage.getItem('gagyebu.autobackup') === today) return;
    try { if (NATIVE.autoBackup(JSON.stringify(S)) === 'ok') localStorage.setItem('gagyebu.autobackup', today); } catch (e) { }
  }
  if (NATIVE) { setTimeout(autoBackup, 3000); setInterval(autoBackup, 3600000); }
  if (NATIVE) window.addEventListener('focus', () => { if (tab === 'settings' || !NATIVE.listenerEnabled()) render(); });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  // 광주은행BC카드 문자(지역화폐 충전·결제)를 예전에 '광주은행 카드'로 넣은 것 → 상생카드로 다시 넣기
  (function fixGwangju() {
    let n = 0;
    for (const e of S.entries.slice()) {
      if (e.manual || e.dupOf != null || e.pairId != null || e.catSet || e.kindSet || !e.raw || e.institution === '광주상생카드') continue;
      if (!/광주카드|광주BC|지역화폐/.test(e.raw)) continue;
      const q = C.parse(e.raw, '');
      if (!q || q.institution !== '광주상생카드') continue;
      remove(e.id); addParsed(q, e.time, e.raw); n++;
    }
    if (n) save();
  })();
  render();
  sync();
})();
