/**
 * 알림가계부 – 구글 시트 받은편지함
 * 아이폰 단축어가 은행·카드 문자를 여기로 보내고(POST), 가계부 웹앱이 읽어 갑니다(GET).
 * 시트의 '문자' 탭에 [받은 시각, 보낸 곳, 내용]이 한 줄씩 쌓입니다. 줄을 지우거나 끼워 넣지 마세요.
 *
 * TOKEN 은 가계부 웹앱 설정 화면에서 만들어진 값으로 바뀌어 들어갑니다.
 */
const TOKEN = '__TOKEN__';

// 시트에서 '확장 프로그램 → Apps Script'로 만들었으면 그 시트를 쓰고,
// script.google.com 에서 새 프로젝트로 만들었으면 '알림가계부 문자함' 시트를 처음 한 번 자동으로 만든다.
function book_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHEET_ID');
  if (id) {
    try { return SpreadsheetApp.openById(id); } catch (err) { /* 지워졌으면 새로 만든다 */ }
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.create('알림가계부 문자함');
  props.setProperty('SHEET_ID', ss.getId());
  return ss;
}

// 처음 한 번: 위에서 setup 을 고르고 ▶ 실행 → 권한 허용 (시트 만들기 + 알림 보내기 권한)
function setup() {
  book_();
  UrlFetchApp.fetch('https://www.gstatic.com/generate_204', { muteHttpExceptions: true });
}

function sheet_() {
  const ss = book_();
  return ss.getSheetByName('문자') || ss.insertSheet('문자');
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) { body = e.parameter || {}; }
  if (String(body.token) !== TOKEN) return out_({ ok: false, error: 'token' });
  if (body.action === 'subscribe') {
    // 가계부 앱이 알림 받을 주소(구독)와 서명 키를 맡긴다
    const props = PropertiesService.getScriptProperties();
    props.setProperty('PUSH_SUB', JSON.stringify(body.subscription));
    props.setProperty('PUSH_KEY', JSON.stringify(body.vapid));
    return out_({ ok: true });
  }
  if (body.action === 'unsubscribe') {
    PropertiesService.getScriptProperties().deleteProperty('PUSH_SUB');
    return out_({ ok: true });
  }
  if (body.action === 'testpush') {
    try { return out_(sendPush_()); } catch (err) { return out_({ ok: false, error: String(err && err.message || err) }); }
  }
  const text = String(body.text || '').trim();
  if (!text) return out_({ ok: false, error: 'empty' });
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_().appendRow([new Date(), String(body.sender || ''), text]);
  } finally {
    lock.releaseLock();
  }
  // 카드 결제면 가계부 앱에 알림 (앱이 이번 결제기간 누적을 계산해서 보여 준다)
  if (isCardPay_(String(body.sender || ''), text)) {
    try { sendPush_(); } catch (err) { /* 알림이 안 가도 기록은 남는다 */ }
  }
  return out_({ ok: true });
}

function isCardPay_(sender, text) {
  if (/^캡처/.test(sender)) return false;
  const t = sender + ' ' + text;
  if (/예정|청구|명세서|광고|한도|거절|인증번호/.test(t)) return false;
  if (!/\d원|[A-Z]{3}\s*\d|\d\s*(달러|유로|엔|위안)/.test(t)) return false;
  return /카드/.test(sender) || /승인|해외취소/.test(text);
}

// ---------- 웹 푸시 (아이폰 홈 화면 앱 알림) ----------
// 내용 없는 푸시를 보내면, 가계부 앱이 깨어나서 시트를 읽고 알림을 띄운다.
function sendPush_() {
  const props = PropertiesService.getScriptProperties();
  const sub = JSON.parse(props.getProperty('PUSH_SUB') || 'null');
  const key = JSON.parse(props.getProperty('PUSH_KEY') || 'null');
  if (!sub || !key) return { ok: false, error: 'nosub' };
  if (!HAS_BIGINT) return { ok: false, error: '프로젝트 설정에서 Chrome V8 런타임 사용을 켜 주세요' };
  const aud = sub.endpoint.match(/^https:\/\/[^/]+/)[0];
  const jwt = vapidJwt_(aud, key);
  const res = UrlFetchApp.fetch(sub.endpoint, {
    method: 'post', muteHttpExceptions: true, payload: '',
    headers: { Authorization: 'vapid t=' + jwt + ', k=' + key.pub, TTL: '86400', Urgency: 'high' },
  });
  const code = res.getResponseCode();
  if (code === 404 || code === 410) props.deleteProperty('PUSH_SUB'); // 알림을 끈 기기
  return { ok: code >= 200 && code < 300, status: code, detail: code >= 300 ? res.getContentText().slice(0, 200) : '' };
}

function b64url_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ''); }
function b64urlStr_(s) { return b64url_(Utilities.newBlob(s).getBytes()); }
function bytesToBig_(bytes) {
  let h = '0x';
  for (let i = 0; i < bytes.length; i++) h += ((bytes[i] + 256) % 256).toString(16).padStart(2, '0');
  return BigInt(h);
}
function bigToBytes_(n, len) {
  let h = n.toString(16).padStart(len * 2, '0');
  const out = [];
  for (let i = 0; i < len; i++) { const v = parseInt(h.substr(i * 2, 2), 16); out.push(v > 127 ? v - 256 : v); }
  return out;
}
function randomBig_() {
  let h = '';
  while (h.length < 80) h += Utilities.getUuid().replace(/-/g, '');
  return BigInt('0x' + h);
}

function vapidJwt_(aud, key) {
  const head = b64urlStr_(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64urlStr_(JSON.stringify({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://github.com/' }));
  const input = head + '.' + claims;
  const z = bytesToBig_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8));
  const d = bytesToBig_(Utilities.base64DecodeWebSafe(key.d + '==='.slice((key.d.length + 3) % 4)));
  const sig = p256Sign_(z, d);
  return input + '.' + b64url_(bigToBytes_(sig.r, 32).concat(bigToBytes_(sig.s, 32)));
}

// 숫자 뒤 n(BigInt 리터럴)을 못 읽는 환경이 있어서 상수로 둔다
const HAS_BIGINT = typeof BigInt === 'function'; // 프로젝트 설정에서 'Chrome V8 런타임'이 꺼져 있으면 없음
const big_ = v => HAS_BIGINT ? BigInt(v) : 0;
const B0 = big_(0), B1 = big_(1), B2 = big_(2), B3 = big_(3), B4 = big_(4), B8 = big_(8);

// P-256 ECDSA (Apps Script 에 내장된 함수가 없어서 직접 계산)
const P256 = {
  p: big_('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff'),
  n: big_('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
  gx: big_('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
  gy: big_('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5'),
};
function mod_(a, m) { const r = a % m; return r >= B0 ? r : r + m; }
function inv_(a, m) {
  let [r0, r1, s0, s1] = [mod_(a, m), m, B1, B0];
  while (r1 !== B0) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; }
  return mod_(s0, m);
}
// 자코비안 좌표 (X, Y, Z)
function pDouble_(P) {
  const p = P256.p, [X, Y, Z] = P;
  if (Y === B0) return [B0, B1, B0];
  const YY = mod_(Y * Y, p), S = mod_(B4 * X * YY, p), ZZ = mod_(Z * Z, p);
  const M = mod_(B3 * (X - ZZ) * (X + ZZ), p);
  const X3 = mod_(M * M - B2 * S, p);
  return [X3, mod_(M * (S - X3) - B8 * YY * YY, p), mod_(B2 * Y * Z, p)];
}
function pAdd_(P, Q) {
  const p = P256.p;
  if (P[2] === B0) return Q;
  if (Q[2] === B0) return P;
  const Z1Z1 = mod_(P[2] * P[2], p), Z2Z2 = mod_(Q[2] * Q[2], p);
  const U1 = mod_(P[0] * Z2Z2, p), U2 = mod_(Q[0] * Z1Z1, p);
  const S1 = mod_(P[1] * Q[2] * Z2Z2, p), S2 = mod_(Q[1] * P[2] * Z1Z1, p);
  if (U1 === U2) return S1 === S2 ? pDouble_(P) : [B0, B1, B0];
  const H = mod_(U2 - U1, p), R = mod_(S2 - S1, p), HH = mod_(H * H, p), HHH = mod_(H * HH, p);
  const X3 = mod_(R * R - HHH - B2 * U1 * HH, p);
  return [X3, mod_(R * (U1 * HH - X3) - S1 * HHH, p), mod_(H * P[2] * Q[2], p)];
}
function pMul_(k) {
  let R = [B0, B1, B0], A = [P256.gx, P256.gy, B1];
  while (k > B0) { if (k & B1) R = pAdd_(R, A); A = pDouble_(A); k >>= B1; }
  const zi = inv_(R[2], P256.p), zi2 = mod_(zi * zi, P256.p);
  return [mod_(R[0] * zi2, P256.p), mod_(R[1] * zi2 * zi, P256.p)];
}
function p256Sign_(z, d) {
  const n = P256.n;
  for (;;) {
    const k = mod_(randomBig_(), n - B1) + B1;
    const r = mod_(pMul_(k)[0], n);
    if (r === B0) continue;
    const s = mod_(inv_(k, n) * (z + r * d), n);
    if (s === B0) continue;
    return { r: r, s: s };
  }
}

function doGet(e) {
  const p = e.parameter || {};
  if (String(p.token) !== TOKEN) return out_({ ok: false, error: 'token' });
  const after = Math.max(0, Number(p.after || 0));
  const sh = sheet_();
  const last = sh.getLastRow();
  const rows = [];
  if (last > after) {
    const vals = sh.getRange(after + 1, 1, last - after, 3).getValues();
    vals.forEach(function (v, i) {
      rows.push({ row: after + 1 + i, time: new Date(v[0]).getTime(), sender: String(v[1]), text: String(v[2]) });
    });
  }
  return out_({ ok: true, rows: rows, last: last });
}
