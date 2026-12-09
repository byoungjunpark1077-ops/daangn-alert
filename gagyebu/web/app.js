/* 알림가계부 웹앱 (아이폰용) – 구글 시트에 쌓인 문자를 읽어 가계부로 만든다. 데이터는 이 기기(localStorage)에 저장. */
(function () {
  'use strict';
  const C = window.GagyebuCore;
  const KEY = 'gagyebu.v1';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = n => Number(n).toLocaleString('ko-KR') + '원';
  const KIND_LABEL = { EXPENSE: '지출', INCOME: '수입', TRANSFER: '이체' };

  // ---------- 저장 ----------
  function blank() {
    return { entries: [], nextId: 1, lastRow: 0, seen: {}, logs: [], catMemo: {}, settings: { myName: '', url: '', token: '', cycleDay: 8, onnuriRate: 10 } };
  }
  let S;
  try { S = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { S = blank(); }
  S.settings = Object.assign(blank().settings, S.settings);
  if (!S.settings.token) {
    const a = new Uint8Array(12); crypto.getRandomValues(a);
    S.settings.token = Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
  }
  S.catMemo = S.catMemo || {};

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
  function guess(cp, kind, inst) {
    if (kind !== 'TRANSFER' && cp) {
      for (const k of memoKeys(cp, kind)) if (S.catMemo[k]) return S.catMemo[k];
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
  const GIFT_RAW = /주식회사\s*카(?![가-힣A-Za-z0-9])/;
  for (const x of S.entries) {
    if (x.manual || !x.raw || !GIFT_RAW.test(x.raw)) continue;
    if (!['주식회사', '주식회사카'].includes(norm(x.counterparty))) continue;
    x.counterparty = (S.nameMemo && S.nameMemo['주식회사카']) || '카카오선물하기';
    if (!x.catSet && x.kind === 'EXPENSE') x.category = guess(x.counterparty, x.kind, x.institution);
  }
  // 규칙이 늘어났을 수 있으니, 직접 고치지 않은 '기타' 내역은 다시 분류한다.
  for (const x of S.entries) {
    if (x.category === '기타' && !x.catSet && x.kind !== 'TRANSFER') x.category = guess(x.counterparty, x.kind, x.institution);
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); }
    catch (e) { toast('저장 공간이 부족해요. 설정에서 백업 후 오래된 기록을 정리해 주세요.'); }
    if (S.settings.push) writePushConfig();
  }

  // 알림용 설정: 서비스워커가 푸시를 받으면 이 값(지금까지의 이번 기간 누적 + 마지막으로 읽은 줄)에
  // 시트의 새 문자를 더해서 누적을 계산한다.
  function writePushConfig() {
    if (!('caches' in window)) return;
    const day = Math.min(28, Math.max(1, Number(S.settings.cycleDay) || 1));
    const d = new Date(); let y = d.getFullYear(), m = d.getMonth();
    if (d.getDate() < day) { m--; if (m < 0) { m = 11; y--; } }
    const start = new Date(y, m, day).getTime(), end = new Date(y, m + 1, day).getTime();
    let total = 0;
    for (const e of S.entries) {
      if (e.time < start || e.time >= end || e.dupOf != null) continue;
      if (e.instType !== 'CARD' && !S.entries.some(x => x.dupOf === e.id && x.instType === 'CARD')) continue;
      total += e.direction === 'OUT' ? e.amount : -e.amount;
    }
    const cfg = { url: S.settings.url, token: S.settings.token, row: S.lastRow, cycleDay: day, cycleStart: start, total };
    caches.open('gagyebu-config').then(c => c.put('config', new Response(JSON.stringify(cfg), { headers: { 'Content-Type': 'application/json' } }))).catch(() => {});
  }

  const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
  async function postScript(body) {
    const res = await fetch(S.settings.url.trim(), { method: 'POST', body: JSON.stringify(Object.assign({ token: S.settings.token }, body)) });
    return res.json();
  }
  async function enablePush() {
    if (!S.settings.url) { toast('먼저 구글 시트를 연결하세요'); return; }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      toast('홈 화면에 추가한 가계부 앱에서 열어야 알림을 켤 수 있어요 (iOS 16.4 이상)'); return;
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
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
      await postScript({ action: 'unsubscribe' });
    } catch (e) { /* 그래도 끈 걸로 */ }
    S.settings.push = false; save(); render(); toast('알림을 껐어요');
  }
  async function testPush() {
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
    const p = C.parse(text, sender);
    let result = '인식 안 됨';
    if (p) result = addParsed(p, time, (sender ? sender + '\n' : '') + text);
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
  const DISCOUNTED = new Set(['온누리상품권']);
  const rateOf = inst => DISCOUNTED.has(inst) ? Math.min(50, Math.max(0, Number(S.settings.onnuriRate) || 0)) : 0;
  function applyDiscount(p) {
    const r = rateOf(p.institution);
    if (!r || p.instType !== 'PAY') return p;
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
      if (r > 0 && r <= 30) S.settings.onnuriRate = r;
    }
  }

  // 알림에 '입금/출금'이 없을 때: 같은 계좌 직전 잔액과 비교해서 정한다
  function fixDirection(p, time) {
    const prev = S.entries.filter(x => x.institution === p.institution && x.balance != null && x.time <= time &&
      (!p.accountHint || !x.accountHint || x.accountHint === p.accountHint)).sort((a, b) => b.time - a.time || b.id - a.id)[0];
    if (prev && prev.balance - p.amount === p.balance) return Object.assign({}, p, { direction: 'OUT' });
    if (prev && prev.balance + p.amount === p.balance) return Object.assign({}, p, { direction: 'IN' });
    return Object.assign({}, p, { direction: 'OUT', dirGuess: true });
  }

  function addParsed(p, time, raw) {
    if (p.foreign) p = fixForeign(p, time);
    if (!p.direction) p = fixDirection(p, time);
    const isCharge = p.instType === 'PAY' && p.direction === 'IN' && !p.isCancel && /충전/.test(raw || '');
    if (!isCharge) p = applyDiscount(p);
    const w = C.TRANSFER_WINDOW_MS;
    const nearby = S.entries.filter(e => Math.abs(e.time - time) <= w);
    const nt = Object.assign({ id: 0, time }, p);

    const dup = C.findDuplicate(nt, nearby);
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
    const kind = (partner || self || topUp) ? 'TRANSFER' : C.defaultKind(p.direction, p.isCancel);
    const e = makeEntry(p, time, raw, kind);
    S.entries.push(e);
    if (partner) { pair(e.id, partner.id); return '이체 (짝 있음)'; }
    if (topUp) { e.memo = e.memo || '충전 (쓴 돈은 결제 알림으로 따로 들어와요)'; learnRate(e); return '이체 (충전)'; }
    if (self) return '이체 (내 이름)';
    return `${KIND_LABEL[kind]} ${won(p.amount)}`;
  }

  function makeEntry(p, time, raw, kind) {
    const nm = p.counterparty && ((S.nameMemo && S.nameMemo[norm(p.counterparty)]) || KNOWN_NAMES[norm(p.counterparty)]);
    if (nm) p = Object.assign({}, p, { counterparty: nm });
    return {
      id: S.nextId++, time, amount: p.amount, direction: p.direction, institution: p.institution,
      instType: p.instType, accountHint: p.accountHint, counterparty: p.counterparty, balance: p.balance,
      isCancel: p.isCancel, category: guess(p.counterparty, kind, p.institution),
      memo: p.discountMemo ? p.discountMemo : p.dirGuess ? '들어온 돈인지 나간 돈인지 확인해 주세요' : p.foreign ? `${p.foreign.cur} ${p.foreign.value}${p.fxGuess ? ' · 원화는 대략 환율' : ''}` : '',
      foreign: p.foreign || null, face: p.face || null, fxGuess: !!p.fxGuess,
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

  // ---------- 구글 시트 동기화 ----------
  let syncing = false;
  async function sync(opts = {}) {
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
    } catch (e) {
      if (opts.loud) toast('시트에 연결하지 못했어요: ' + e.message);
    } finally {
      syncing = false; $('#syncBtn').classList.remove('spin');
    }
  }

  // ---------- 화면 ----------
  const TAB_KEY = 'gagyebu.tab';
  let tab = localStorage.getItem(TAB_KEY) || 'card';
  if (!['card', 'bank', 'list', 'stats', 'settings'].includes(tab)) tab = 'card';
  let month = (() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; })();
  const cycleDay = () => Math.min(28, Math.max(1, Number(S.settings.cycleDay) || 1));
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

  function monthEntries() {
    const start = new Date(month.y, month.m, 1).getTime();
    const end = new Date(month.y, month.m + 1, 1).getTime();
    return S.entries.filter(e => e.time >= start && e.time < end);
  }

  function emoji(e) {
    if (e.kind === 'TRANSFER') return '🔁';
    if (e.kind === 'INCOME') return '💰';
    return { '식비': '🍚', '카페': '☕', '편의점': '🏪', '마트·쇼핑': '🛒', '교통': '🚕', '주거·통신': '🏠',
      '의료': '💊', '문화·여가': '🎬', '송금': '💸', '선물': '🎁', '리드·악기': '🎷' }[e.category] || '🧾';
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
    const expense = active.filter(e => e.kind === 'EXPENSE').reduce((s, e) => s + signed(e), 0);
    const transfers = visible.filter(e => e.kind === 'TRANSFER').length;
    const left = income - expense;

    let h = '';
    if (!S.settings.url) {
      h += `<div class="card warn"><h3>구글 시트 연결이 아직 안 됐어요</h3>
        <div class="sub">연결하면 은행·카드 문자가 자동으로 들어옵니다.</div>
        <button class="btn" data-go="settings">설정하러 가기</button></div>`;
    }
    h += `<div class="card">
      <div class="row2"><div><div class="sub">수입</div><div class="big income">${won(income)}</div></div>
      <div style="text-align:right"><div class="sub">지출</div><div class="big">${won(expense)}</div></div></div>
      <hr><div class="row2"><span>남은 돈</span><b class="${left >= 0 ? 'income' : 'neg'}">${left >= 0 ? '+' : ''}${won(left)}</b></div>
      ${transfers ? `<div class="sub">내 계좌끼리 옮긴 이체 ${transfers}건은 합계에서 뺐어요</div>` : ''}
    </div>`;

    if (!visible.length) h += `<div class="empty">이 달 내역이 없어요.<br>문자가 오면 자동으로 쌓이고, + 로 직접 넣을 수도 있어요.</div>`;

    const days = new Map();
    for (const e of visible) {
      const d = new Date(e.time); const k = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      if (!days.has(k)) days.set(k, []); days.get(k).push(e);
    }
    for (const list of days.values()) {
      const d = new Date(list[0].time);
      const spent = list.filter(e => e.kind === 'EXPENSE').reduce((s, e) => s + signed(e), 0);
      h += `<div class="day">${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})${spent ? `<span>-${won(spent)}</span>` : ''}</div>`;
      for (const e of list) {
        const partner = e.pairId != null ? byId.get(e.pairId) || get(e.pairId) : null;
        const title = e.kind === 'TRANSFER' && partner ? `${e.institution} → ${partner.institution}`
          : (e.counterparty || e.institution);
        const t = new Date(e.time);
        const sub = [
          (e.kind !== 'TRANSFER' || !partner) ? e.institution : null,
          `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`,
          e.category,
          dupCount[e.id] ? `알림 ${dupCount[e.id] + 1}개 합침` : null,
          e.memo || null,
        ].filter(Boolean).join(' · ');
        let amt, cls;
        if (e.kind === 'TRANSFER') { amt = won(e.amount); cls = 'transfer'; }
        else if (e.kind === 'INCOME') { amt = '+' + won(e.amount); cls = 'income'; }
        else if (e.direction === 'IN') { amt = '+' + won(e.amount) + ' 환불'; cls = 'income'; }
        else { amt = '-' + won(e.amount); cls = 'expense'; }
        h += `<button class="item" data-id="${e.id}"><span class="emo">${emoji(e)}</span>
          <span class="mid"><div class="t">${esc(title)}</div><div class="s">${esc(sub)}</div></span>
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
  function connectWarn() {
    return S.settings.url ? '' : `<div class="card warn"><h3>구글 시트 연결이 아직 안 됐어요</h3>
      <div class="sub">연결하면 은행·카드 문자가 자동으로 들어옵니다.</div>
      <button class="btn" data-go="settings">설정하러 가기</button></div>`;
  }

  // ---------- 카드 ----------
  // 카드 결제 = 카드 문자로 들어온 내역 (체크카드 승인과 통장 출금이 합쳐진 경우도 카드로 셈)
  function cardTx(e) {
    if (e.dupOf != null) return null;
    if (e.instType === 'CARD') return e;
    return S.entries.find(x => x.dupOf === e.id && x.instType === 'CARD') || null;
  }
  function renderCard() {
    const { start, end } = cycleRange();
    const list = S.entries.filter(e => e.time >= start && e.time < end)
      .map(e => ({ e, c: cardTx(e) })).filter(x => x.c).sort((a, b) => b.e.time - a.e.time || b.e.id - a.e.id);
    const amt = x => x.e.direction === 'OUT' ? x.e.amount : -x.e.amount;
    const total = list.reduce((s, x) => s + amt(x), 0);
    const cards = new Map();
    for (const x of list) cards.set(x.c.institution, (cards.get(x.c.institution) || 0) + amt(x));
    const now = Date.now();
    const daysLeft = now >= start && now < end ? Math.ceil((end - now) / 86400000) : null;
    let h = connectWarn();
    h += `<div class="card"><div class="sub">이번 결제기간 모든 카드 누적 사용</div>
      <div class="big xl">${won(total)}</div>
      <div class="sub">${cycleTitle()}${daysLeft != null ? ` · ${daysLeft}일 남음` : ''} · ${list.length}건</div>
      ${cards.size ? '<hr>' + [...cards].sort((a, b) => b[1] - a[1]).map(([k, v]) =>
        `<div class="row2"><span>💳 ${esc(k)}</span><b>${won(v)}</b></div>`).join('') : ''}
    </div>`;
    if (!list.length) h += `<div class="empty">이 기간 카드 사용 내역이 없어요.<br>결제기간 시작일은 설정에서 바꿀 수 있어요 (지금: 매달 ${cycleDay()}일).</div>`;
    h += byDay(list.map(x => {
      const e = x.e, c = x.c;
      const refund = e.direction === 'IN';
      const sub = [c.institution, hhmm(e.time), e.category, e.memo || null].filter(Boolean).join(' · ');
      return { time: e.time, sum: amt(x), html: itemHtml(e.id, refund ? '↩️' : emoji(e), c.counterparty || e.counterparty || c.institution, sub,
        refund ? '+' + won(e.amount) + ' 취소' : '-' + won(e.amount), refund ? 'income' : 'expense') };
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
    const exp = monthEntries().filter(e => e.dupOf == null && e.kind === 'EXPENSE');
    const group = key => {
      const m = {}; exp.forEach(e => { m[e[key]] = (m[e[key]] || 0) + signed(e); });
      return Object.entries(m).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    };
    const cats = group('category'), insts = group('institution');
    const total = Math.max(1, cats.reduce((s, [, v]) => s + v, 0));
    $('#tab-stats').innerHTML = `<div class="card"><h3>카테고리별 지출</h3>
        ${cats.length ? bars(cats, total) : '<div class="sub">이 달 지출이 없어요.</div>'}</div>
      ${insts.length ? `<div class="card"><h3>결제 수단별 지출</h3>${bars(insts, total)}</div>` : ''}`;
  }

  function copyBox(id, value) {
    return `<div class="copybox"><input id="${id}" readonly value="${esc(value)}"><button data-copy="${id}">복사</button></div>`;
  }

  function renderSettings() {
    const st = S.settings;
    const fmt = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    $('#tab-settings').innerHTML = `
      <div class="card"><h3>내 이름</h3>
        <div class="sub">카카오페이 → 내 은행처럼 내 계좌끼리 옮긴 돈을 이체로 처리하는 데 써요.
        은행 입금 문자에 보낸 사람이 내 이름이면 수입이 아니라 이체로 넣습니다.</div>
        <input id="myName" placeholder="예: 홍길동" value="${esc(st.myName)}" style="margin-top:8px"></div>

      <div class="card"><h3>카드 결제 알림 ${st.push ? '<span class="ok">✓ 켜짐</span>' : ''}</h3>
        <div class="sub">카드를 쓰면 이 앱에서 "💳 신한카드 15,100원 · GS25 / 이번 결제기간 누적 120,600원" 알림이 와요.
        홈 화면에 추가한 가계부 앱에서 켜야 해요.</div>
        <div class="sub" style="margin-top:6px"><b>처음 한 번:</b> 구글 시트 코드를 새 버전으로 바꿔 주세요 —
          아래 1번의 <b>코드 복사</b> → script.google.com 의 내 프로젝트에 전부 바꿔 붙여넣고 저장 →
          맨 위 함수 목록에서 <b>setup</b> 을 고르고 <b>▶ 실행</b> → 권한 허용 →
          <b>배포 → 배포 관리 → ✏️ → 버전: 새 버전 → 배포</b> (주소는 그대로예요).</div>
        ${st.push ? '<button class="btn" id="testPush">시험 알림 보내기</button><button class="btn line" id="pushOff">알림 끄기</button>'
          : '<button class="btn" id="pushOn">알림 켜기</button>'}</div>

      <div class="card"><h3>온누리상품권 할인율</h3>
        <div class="sub">온누리로 결제한 돈은 이 비율만큼 깎아서 실제로 낸 돈으로 넣어요. (예: 10 → 1만 원 결제는 9천 원)
        충전할 때 통장 출금 알림과 온누리 충전 알림이 둘 다 오면 저절로 맞춰져요.</div>
        <input id="onnuriRate" type="number" inputmode="decimal" min="0" max="50" step="0.5" value="${esc(String(st.onnuriRate ?? 10))}" style="margin-top:8px"></div>

      <div class="card"><h3>카드 결제기간 시작일</h3>
        <div class="sub">카드 탭은 매달 이 날부터 다음 달 전날까지 쓴 돈을 보여 줘요. (예: 8 → 8일 ~ 다음 달 7일)</div>
        <input id="cycleDay" type="number" inputmode="numeric" min="1" max="28" value="${cycleDay()}" style="margin-top:8px"></div>

      <div class="card"><h3>1. 구글 시트 만들기 ${st.url ? '<span class="ok">✓ 연결됨</span>' : ''}</h3>
        <ol class="steps">
          <li>아래 <b>코드 복사</b>를 누릅니다.</li>
          <li>크롬이나 사파리에서 <b>script.google.com</b> 을 열고 구글 로그인 →
              (휴대폰이면 크롬 ⋯ 또는 사파리 가가 → <b>데스크톱 사이트 요청</b>) → <b>새 프로젝트</b>.</li>
          <li>원래 있던 코드를 지우고 붙여넣은 뒤 저장(💾)합니다.</li>
          <li>오른쪽 위 <b>배포 → 새 배포</b> → 톱니바퀴에서 <b>웹 앱</b> 선택 →
              실행 계정 <b>나</b>, 액세스 권한 <b>모든 사용자</b> → 배포.
              (권한 확인 창이 뜨면 내 계정 선택 → 고급 → 이동 → 허용)</li>
          <li>나온 <b>웹 앱 URL</b>(https://script.google.com/macros/s/…/exec)을 복사해 아래에 붙여넣고 <b>연결 확인</b>.
              문자를 모아 둘 시트 '알림가계부 문자함'은 구글 드라이브에 자동으로 생깁니다.</li>
        </ol>
        <button class="btn line" id="copyScript">코드 복사</button>
        <div class="sub" style="margin-top:6px">코드 안에 이 기기만 아는 비밀 토큰이 들어 있어서, 주소를 알아도 남이 읽거나 쓸 수 없어요.</div>
        <input id="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(st.url)}" style="margin-top:10px">
        <button class="btn" id="testUrl">연결 확인</button></div>

      <div class="card"><h3>2. 아이폰 단축어 자동화 만들기</h3>
        <div class="sub">문자가 오는 순간 조용히 시트로 보내는 자동화입니다. 한 번만 만들면 됩니다.</div>
        <ol class="steps">
          <li><b>단축어</b> 앱 → 아래 <b>자동화</b> → <b>+</b> (새로운 자동화)</li>
          <li><b>메시지</b> 선택 → <b>메시지 내용 포함</b>에 <code>신한</code>처럼 은행·카드 이름 입력 → <b>즉시 실행</b> 선택 → 다음</li>
          <li><b>새로운 빈 자동화</b> → 동작 검색에서 <b>URL의 콘텐츠 가져오기</b> 추가</li>
          <li>URL 자리에 아래 <b>시트 주소</b>를 붙여넣기</li>
          <li>동작의 <b>›</b> 를 눌러 펼치고 → 방법 <b>POST</b>, 요청 본문 <b>JSON</b></li>
          <li><b>새로운 필드 추가 → 텍스트</b>: 키 <code>token</code>, 값은 아래 <b>토큰</b> 붙여넣기</li>
          <li><b>새로운 필드 추가 → 텍스트</b>: 키 <code>text</code>, 값 칸을 누르고 키보드 위에서 <b>단축어 입력</b> 선택</li>
          <li>완료. 이제 은행·카드 문자가 오면 자동으로 시트에 쌓이고, 이 앱을 열면 들어옵니다.</li>
        </ol>
        <div class="sub">시트 주소</div>${copyBox('cUrl', st.url || '(1번을 먼저 하세요)')}
        <div class="sub">토큰</div>${copyBox('cTok', st.token)}
        <div class="sub" style="margin-top:6px">은행·카드 <b>앱 알림</b>도 쓸 수 있어요: 자동화 → <b>앱</b>의 알림 수신(<b>앱에서 알림을 수신할 때</b>) → 은행·카드 앱 고르기 →
          위와 같은 동작에 필드 <code>sender</code>(값: 앱 이름, 예 <code>신한 슈퍼SOL</code>)를 하나 더 넣으면 됩니다.
          문자와 앱 알림이 둘 다 와도 한 건으로 합쳐져요.</div></div>

      <div class="card"><h3>3. 홈 화면에 추가</h3>
        <div class="sub">사파리 아래 <b>공유(□↑) → 홈 화면에 추가</b>. 홈 화면에서 열어야 데이터가 지워지지 않고 앱처럼 열립니다.</div></div>

      <div class="card"><h3>문자 붙여넣기 / 인식 시험</h3>
        <div class="sub">은행·카드 문자를 붙여넣으면 어떻게 읽히는지 보고 바로 넣을 수 있어요.</div>
        <textarea id="sample" placeholder="[Web발신]&#10;신한카드(1234)승인 …" style="margin-top:8px"></textarea>
        <div id="sampleOut" class="sub"></div></div>

      <div class="card"><h3>백업·내보내기</h3>
        <button class="btn line" id="csv">엑셀(CSV)로 내보내기</button>
        <button class="btn line" id="backup">백업 파일 저장</button>
        <label class="btn line">백업 불러오기<input type="file" id="restore" accept=".json,application/json" hidden></label>
        <div class="sub" style="margin-top:8px">휴대폰을 바꾸거나 데이터가 지워졌다면, 시트의 문자로 처음부터 다시 만들 수 있어요 (직접 고친 내용은 사라짐).</div>
        <button class="btn danger" id="rebuild">시트에서 처음부터 다시 불러오기</button></div>

      <div class="card"><h3>최근 받은 문자</h3>
        <div class="sub">'인식 안 됨'이 있으면 그 문자 형식을 알려주세요. 고쳐 넣을게요.</div>
        ${S.logs.slice(0, 100).map(l => `<div class="log"><div class="h"><span>${fmt(l.time)} ${esc(l.sender || '')}</span>
          <span class="${l.result === '인식 안 됨' ? 'bad' : 'good'}">${esc(l.result)}</span></div>${esc(l.text).slice(0, 300)}</div>`).join('') || '<div class="sub">아직 없어요.</div>'}
      </div>`;
  }

  // ---------- 대화상자 ----------
  function chips(name, options, selected) {
    return `<div class="chips" data-name="${name}">${options.map(o =>
      `<button type="button" class="chip ${o.value === selected ? 'on' : ''}" data-value="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div>`;
  }
  const catOptions = kind => (kind === 'INCOME' ? C.INCOME_CATS : C.EXPENSE_CATS).map(c => ({ value: c, label: c }));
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
    const html = `<h2>${e.manual ? '직접 넣은 내역' : esc(e.institution) + ' 문자'}</h2>
      <div class="sub">${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</div>
      <div><label>금액</label><input name="amount" inputmode="numeric" value="${e.amount}"></div>
      <div><label>내용 (가맹점·보낸 사람)</label><input name="cp" value="${esc(e.counterparty || '')}"></div>
      <div><label>메모</label><input name="memo" value="${esc(e.memo || '')}"></div>
      <div><label>구분</label>${chips('kind', kindOptions(true), e.kind)}</div>
      <div data-cat>${e.kind === 'TRANSFER' ? '<div class="sub">이체는 수입·지출 합계에 넣지 않아요 (내 계좌끼리 옮긴 돈, 적금 등).</div>'
        : `<label>카테고리</label>${chips('category', catOptions(e.kind), e.category)}`}</div>
      ${partner ? `<hr><div>🔁 이체 짝: ${esc(partner.institution)} ${partner.direction === 'IN' ? '+' : '-'}${won(partner.amount)}</div>
        <button class="btn line" data-act="unpair">이체 아님 (짝 풀기)</button>` : ''}
      ${dups.length ? `<hr><b>같은 거래로 보고 합친 문자</b>${dups.map(x =>
        `<div class="row2"><span>${esc(x.institution)} ${won(x.amount)}</span><button class="btn line" data-act="separate" data-id="${x.id}">따로 떼기</button></div>`).join('')}` : ''}
      ${e.raw ? `<details><summary class="sub">원래 문자 보기</summary><div class="raw">${esc(e.raw)}</div></details>` : ''}
      <hr><button class="btn danger" data-act="delete">삭제</button>
      <div class="actions"><button value="cancel" formnovalidate>닫기</button><button value="ok">저장</button></div>`;
    openDialog(html, (form, val) => {
      const amount = parseInt(form.amount.value.replace(/\D/g, ''), 10);
      if (!amount) { toast('금액을 확인하세요'); return false; }
      const kind = val('kind') || e.kind;
      if (e.kind === 'TRANSFER' && kind !== 'TRANSFER' && e.pairId != null) unpair(e.id);
      const before = e.category, beforeCp = e.counterparty;
      Object.assign(e, { amount, counterparty: form.cp.value.trim(), memo: form.memo.value.trim(), kind,
        category: kind === 'TRANSFER' ? '이체' : (val('category') || e.category) });
      if (kind !== 'TRANSFER' && e.counterparty && (e.category !== before || e.counterparty !== beforeCp)) {
        e.catSet = true;
        const n = learn(e, beforeCp);
        toast(`앞으로 '${e.counterparty}'은(는) ${e.category}(으)로 넣을게요` + (n ? ` · ${n}건 같이 바꿈` : ''));
      }
      save(); render();
    }, (act, data) => {
      if (act === 'unpair') unpair(e.id);
      else if (act === 'separate') { const x = get(Number(data.id)); if (x) x.dupOf = null; }
      else if (act === 'delete') { if (!confirm('이 내역을 삭제할까요?')) return false; remove(e.id); }
      save(); render();
    });
  }

  function addDialog() {
    const today = new Date(); const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const html = `<h2>직접 넣기</h2>
      <div><label>날짜</label><input type="date" name="date" value="${iso}"></div>
      <div><label>금액</label><input name="amount" inputmode="numeric" placeholder="0"></div>
      <div><label>내용</label><input name="cp"></div>
      <div><label>결제 수단</label><input name="inst" value="현금"></div>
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
      const cp = form.cp.value.trim();
      S.entries.push({
        id: S.nextId++, time: t, amount, direction: kind === 'INCOME' ? 'IN' : 'OUT',
        institution: form.inst.value.trim() || '현금', instType: 'UNKNOWN', accountHint: null, counterparty: cp,
        balance: null, isCancel: false, category: val('category') || guess(cp, kind), memo: form.memo.value.trim(),
        kind, dupOf: null, pairId: null, manual: true, raw: null,
      });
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
    if (tabBtn) { tab = tabBtn.dataset.tab; render(); window.scrollTo(0, 0); return; }
    const go = t.closest('[data-go]');
    if (go) { tab = go.dataset.go; render(); return; }
    const item = t.closest('.item');
    if (item) { const e = get(Number(item.dataset.id)); if (e) editDialog(e); return; }
    const cp = t.closest('[data-copy]');
    if (cp) { copyText($('#' + cp.dataset.copy).value); return; }

    switch (t.id) {
      case 'prevMonth': if (tab === 'card') cycle = shift(cycle, -1); else month = shift(month, -1); render(); break;
      case 'nextMonth': if (tab === 'card') cycle = shift(cycle, 1); else month = shift(month, 1); render(); break;
      case 'syncBtn': sync({ loud: true }); break;
      case 'pushOn': enablePush(); break;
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
        if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { toast('script.google.com 으로 시작하는 웹 앱 URL을 넣어 주세요'); break; }
        try {
          const j = await (await fetch(`${url}?token=${encodeURIComponent(S.settings.token)}&after=999999999`, { cache: 'no-store' })).json();
          if (j.ok) { S.settings.url = url; save(); toast('연결됐어요!'); render(); sync({ loud: true }); }
          else toast(j.error === 'token' ? '토큰이 달라요. 코드를 다시 복사해 붙여넣고 "새 배포" 하세요.' : '오류: ' + j.error);
        } catch (e) { toast('연결 실패: 액세스 권한이 "모든 사용자"인지 확인하세요'); }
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

  document.addEventListener('input', ev => {
    const t = ev.target;
    if (t.id === 'myName') { S.settings.myName = t.value.trim(); save(); }
    if (t.id === 'onnuriRate') {
      const n = parseFloat(t.value);
      if (n >= 0 && n <= 50) { S.settings.onnuriRate = n; save(); }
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
    const r = ingest(text, '', now, 'paste:' + now);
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

  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  setInterval(() => { if (!document.hidden) sync(); }, 60000);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  render();
  sync();
})();
