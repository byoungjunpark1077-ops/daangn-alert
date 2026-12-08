/**
 * 알림가계부 – 구글 시트 받은편지함
 * 아이폰 단축어가 은행·카드 문자를 여기로 보내고(POST), 가계부 웹앱이 읽어 갑니다(GET).
 * 시트의 '문자' 탭에 [받은 시각, 보낸 곳, 내용]이 한 줄씩 쌓입니다. 줄을 지우거나 끼워 넣지 마세요.
 *
 * TOKEN 은 가계부 웹앱 설정 화면에서 만들어진 값으로 바뀌어 들어갑니다.
 */
const TOKEN = '__TOKEN__';

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  return ss.getSheetByName('문자') || ss.insertSheet('문자');
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) { body = e.parameter || {}; }
  if (String(body.token) !== TOKEN) return out_({ ok: false, error: 'token' });
  const text = String(body.text || '').trim();
  if (!text) return out_({ ok: false, error: 'empty' });
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_().appendRow([new Date(), String(body.sender || ''), text]);
  } finally {
    lock.releaseLock();
  }
  return out_({ ok: true });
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
