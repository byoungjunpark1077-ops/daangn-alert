// 오프라인에서도 열리도록 앱 파일을 캐시 (네트워크 우선, 실패하면 캐시)
const CACHE = 'gagyebu-v34';
const CONFIG = 'gagyebu-config'; // 알림 계산용 설정 (앱이 써 둠)
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'core.js', 'apps-script.gs', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png'];

importScripts('core.js');
const C = self.GagyebuCore;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== CONFIG).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // 구글 시트 요청은 건드리지 않음
  e.respondWith(
    // 브라우저 캐시(최대 10분)에 묵은 파일이 남지 않게 매번 서버에 새 버전이 있는지 확인
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request))
  );
});

// ---------- 카드 결제 알림 ----------
// 시트 스크립트가 내용 없는 푸시를 보내면: 시트에서 새 문자를 읽어 이번 결제기간 누적을 계산해 알림을 띄운다.
const won = n => Math.round(n).toLocaleString('ko-KR') + '원';

function cycleOf(now, day) {
  const d = new Date(now);
  let y = d.getFullYear(), m = d.getMonth();
  if (d.getDate() < day) { m--; if (m < 0) { m = 11; y--; } }
  return { start: new Date(y, m, day).getTime(), end: new Date(y, m + 1, day).getTime() };
}
function rangeText(c) {
  const a = new Date(c.start), b = new Date(c.end - 1);
  return `${a.getMonth() + 1}/${a.getDate()}~${b.getMonth() + 1}/${b.getDate()}`;
}

async function buildNotice() {
  const res = await caches.open(CONFIG).then(c => c.match('config'));
  if (!res) return null;
  const cfg = await res.json();
  if (!cfg.url) return null;
  const u = `${cfg.url}${cfg.url.includes('?') ? '&' : '?'}token=${encodeURIComponent(cfg.token)}&after=${cfg.row || 0}`;
  const j = await (await fetch(u, { cache: 'no-store' })).json();
  if (!j.ok) return null;
  const cyc = cycleOf(Date.now(), cfg.cycleDay || 8);
  const list = [];
  let id = 0, last = null;
  for (const r of (j.rows || []).sort((a, b) => a.row - b.row)) {
    if (/^캡처/.test(String(r.sender || '').trim())) continue;   // 스크린샷 글자는 앱에서 확인하고 넣는다
    const p = C.parse(r.text, r.sender);
    if (!p || !p.direction) continue;
    const t = Object.assign({ id: ++id, time: r.time || Date.now() }, p);
    const d = C.findDuplicate(t, list);
    if (d) {                                   // 같은 결제가 두 번 오면(온누리 일반결제 + 카드) 카드 쪽으로 센다
      if (t.instType === 'CARD' && d.instType !== 'CARD') { list[list.indexOf(d)] = t; last = t; }
      continue;
    }
    list.push(t);
    if (t.instType === 'CARD') last = t;
    else if (t.instType === 'PAY' && t.direction === 'OUT' && !t.generalPay && cfg.rates && cfg.rates[t.institution] != null) last = t;
  }
  const base = cfg.cycleStart === cyc.start ? (cfg.total || 0) : 0;
  const sum = base + list.filter(t => t.instType === 'CARD' && t.time >= cyc.start && t.time < cyc.end)
    // 다음 달에 낼 돈 기준: 할부는 이번 회차 금액만
    .reduce((s, t) => s + (t.direction === 'OUT' ? (t.installment ? Math.round(t.amount / t.installment) : t.amount) : -t.amount), 0);
  if (!last) return { title: '💳 카드 결제', body: `${rangeText(cyc)} 카드값 ${won(sum)}` };
  const cancel = last.direction === 'IN';
  if (last.instType === 'PAY') {
    const paid = Math.round(last.amount * (100 - cfg.rates[last.institution]) / 100);
    return {
      title: `🎟️ ${last.institution} ${won(paid)}${last.counterparty ? ' · ' + last.counterparty : ''}`,
      body: `카드 결제기간(${rangeText(cyc)}) 카드값 ${won(sum)}`,
    };
  }
  return {
    title: `💳 ${last.institution} ${cancel ? '+' : ''}${won(last.amount)}${cancel ? ' 취소' : ''}${!cancel && last.installment ? ` (${last.installment}개월)` : ''}${last.counterparty ? ' · ' + last.counterparty : ''}`,
    body: `이번 결제기간(${rangeText(cyc)}) 카드값 ${won(sum)}`,
  };
}

self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let n = null;
    try { n = await buildNotice(); } catch (err) { /* 시트를 못 읽어도 알림은 띄운다 */ }
    if (!n) n = { title: '💳 카드 결제', body: '가계부를 열면 이번 결제기간 누적을 볼 수 있어요' };
    await self.registration.showNotification(n.title, { body: n.body, icon: 'icon-192.png', badge: 'icon-192.png' });
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
