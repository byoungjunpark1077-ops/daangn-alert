// node --test gagyebu/web/core.test.js  (안드로이드 core 테스트와 같은 사례)
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('./core.js');

const p = (text, sender = '') => {
  const r = C.parse(text, sender);
  assert.ok(r, '인식 실패: ' + text);
  return r;
};

test('신한카드 한 줄 문자', () => {
  const r = p('[Web발신]\n신한카드(1234)승인 홍*동 12,500원(일시불)12/08 13:24 스타벅스 누적1,234,567원');
  assert.equal(r.amount, 12500); assert.equal(r.direction, 'OUT'); assert.equal(r.institution, '신한카드');
  assert.equal(r.instType, 'CARD'); assert.equal(r.counterparty, '스타벅스'); assert.equal(r.balance, 1234567);
  assert.equal(r.accountHint, '1234');
});

test('KB국민카드 여러 줄 문자', () => {
  const r = p('[Web발신]\nKB국민카드1*2*승인\n홍*동님\n8,900원 일시불\n12/08 13:24\nGS25 역삼점\n누적345,000원');
  assert.equal(r.amount, 8900); assert.equal(r.institution, 'KB국민카드');
  assert.equal(r.counterparty, 'GS25 역삼점'); assert.equal(r.accountHint, '1*2*');
});

test('국민은행 문자 (원 없음)', () => {
  const r = p('[Web발신]\n[KB]12/08 13:24 123456**789 홍길동 입금 50,000 잔액 1,234,567');
  assert.equal(r.amount, 50000); assert.equal(r.direction, 'IN'); assert.equal(r.institution, 'KB국민은행');
  assert.equal(r.counterparty, '홍길동'); assert.equal(r.balance, 1234567);
});

test('은행 출금 (입출금 단어 무시)', () => {
  const r = p('[Web발신]\n신한은행 입출금통장 출금 7,000원 김밥천국');
  assert.equal(r.direction, 'OUT'); assert.equal(r.counterparty, '김밥천국');
});

test('카드 승인취소는 환불', () => {
  const r = p('[Web발신]\n삼성카드 승인취소 홍*동 12,500원 12/08 14:00 스타벅스');
  assert.equal(r.direction, 'IN'); assert.ok(r.isCancel);
  assert.equal(C.defaultKind(r.direction, r.isCancel), 'EXPENSE');
});

test('개인 문자·예정·광고는 무시', () => {
  assert.equal(C.parse('아까 3,000원 보냈어', '010-1234-5678'), null);
  assert.equal(C.parse('[Web발신]\n신한은행 12/10 자동이체 출금 예정 금액 55,000원'), null);
  assert.equal(C.parse('[Web발신]\n(광고) 삼성카드 최대 30,000원 캐시백'), null);
});

const t0 = 1765000000000, min = m => t0 + m * 60000;
const tx = (id, institution, instType, direction, o = {}) =>
  ({ id, institution, instType, direction, amount: 10000, time: t0, ...o });

test('카카오페이 → 은행은 이체', () => {
  const kakao = tx(1, '카카오페이', 'PAY', 'OUT', { counterparty: '홍길동' });
  const bank = tx(2, 'KB국민은행', 'BANK', 'IN', { time: min(1), counterparty: '홍길동' });
  assert.equal(C.findTransferPartner(bank, [kakao], null), kakao);
  assert.equal(C.findDuplicate(bank, [kakao]), null);
});

test('이름이 다르면 이체 아님', () => {
  const a = tx(1, '카카오페이', 'PAY', 'OUT', { counterparty: '김철수' });
  const b = tx(2, 'KB국민은행', 'BANK', 'IN', { time: min(1), counterparty: '이영희' });
  assert.equal(C.isTransferPair(a, b, null), false);
});

test('짝 없이도 보낸 사람이 나면 이체 (아이폰: 카카오페이 문자 없음)', () => {
  const bank = tx(2, 'KB국민은행', 'BANK', 'IN', { counterparty: '홍길동' });
  assert.equal(C.isSelfTransfer(bank, '홍길동'), true);
  assert.equal(C.isSelfTransfer({ ...bank, counterparty: '김철수' }, '홍길동'), false);
  assert.equal(C.isSelfTransfer({ ...bank, instType: 'CARD' }, '홍길동'), false);
});

test('체크카드 승인 + 통장 출금은 중복', () => {
  const card = tx(1, '신한카드', 'CARD', 'OUT', { amount: 7000 });
  const bank = tx(2, '신한은행', 'BANK', 'OUT', { amount: 7000, time: min(1) });
  assert.equal(C.findDuplicate(bank, [card]), card);
});

test('같은 카드 같은 금액이라도 누적이 다르면 별개', () => {
  const a = tx(1, '신한카드', 'CARD', 'OUT', { amount: 4500, balance: 100000 });
  const b = tx(2, '신한카드', 'CARD', 'OUT', { amount: 4500, time: min(1), balance: 104500 });
  assert.equal(C.findDuplicate(b, [a]), null);
});

test('카테고리', () => {
  assert.equal(C.guessCategory('스타벅스', 'EXPENSE'), '카페');
  assert.equal(C.guessCategory('GS25 역삼점', 'EXPENSE'), '편의점');
  assert.equal(C.guessCategory('김철수', 'EXPENSE', '카카오페이'), '송금');
});

test('신한은행 문자 ("신한"으로 시작)', () => {
  const r = p('[Web발신]\n신한12/08 13:24\n110-***-123456\n출금 12,500\n잔액 1,234,567\n 홍길동');
  assert.equal(r.amount, 12500); assert.equal(r.direction, 'OUT'); assert.equal(r.institution, '신한은행');
  assert.equal(r.instType, 'BANK'); assert.equal(r.counterparty, '홍길동'); assert.equal(r.balance, 1234567);
});

test('신한체크 승인은 신한카드', () => {
  const r = p('[Web발신]\n신한체크승인 홍*동 4,500원 12/08 13:24 메가커피');
  assert.equal(r.institution, '신한카드'); assert.equal(r.instType, 'CARD');
});

test('신한체크 승인 + 신한은행 출금 문자는 한 건', () => {
  const card = { id: 1, time: 0, ...C.parse('[Web발신]\n신한체크승인 홍*동 4,500원 12/08 13:24 메가커피') };
  const bank = { id: 2, time: 30000, ...C.parse('[Web발신]\n신한12/08 13:24\n110-***-123456\n출금 4,500\n잔액 95,500\n 신한체크') };
  assert.equal(C.findDuplicate(bank, [card]), card);
});

test('GS 계열 카테고리', () => {
  for (const cp of ['GS25 역삼점', '지에스25역삼', '지에스(GS25)강남', 'GS 25 선릉']) assert.equal(C.guessCategory(cp, 'EXPENSE'), '편의점', cp);
  assert.equal(C.guessCategory('GS칼텍스 역삼주유소', 'EXPENSE'), '교통');
  assert.equal(C.guessCategory('지에스칼텍스', 'EXPENSE'), '교통');
  assert.equal(C.guessCategory('GS더프레시 역삼', 'EXPENSE'), '마트·쇼핑');
});

test('실제 신한카드 문자: 지에스(GS)25', () => {
  const r = p('[Web발신]\n신한카드(0099)승인 박*준 15,100원(일시불)12/08 21:34 지에스(GS)25 누적4,485,352원');
  assert.equal(r.amount, 15100); assert.equal(r.counterparty, 'GS25');
  assert.equal(C.guessCategory(r.counterparty, 'EXPENSE'), '편의점');
});

test('해외승인·해외취소 (외화)', () => {
  const a = p('[Web발신]\n신한(0099)해외승인 박*준 CAD 50.00 (CA)10/13 04:23 BIKE SHARE 누적6,375,883원');
  assert.equal(a.institution, '신한카드'); assert.equal(a.instType, 'CARD'); assert.equal(a.direction, 'OUT');
  assert.deepEqual(a.foreign, { cur: 'CAD', value: 50 }); assert.equal(a.counterparty, 'BIKE SHARE');
  assert.equal(a.balance, 6375883); assert.ok(a.amount > 0);
  const c = p('[Web발신]\n신한해외취소 박*준(0099) 10/15 04:48 CAD 50.00 (CA)BIKE SHARE 누적6,427,997원');
  assert.equal(c.institution, '신한카드'); assert.equal(c.direction, 'IN'); assert.ok(c.isCancel);
  assert.deepEqual(c.foreign, { cur: 'CAD', value: 50 }); assert.equal(c.counterparty, 'BIKE SHARE');
  const e = p('[Web발신]\n신한(0099)해외승인 박*준 241.53 유로 (TR)11/09 14:44 LAVOROREED 누적5,337,011원');
  assert.deepEqual(e.foreign, { cur: 'EUR', value: 241.53 }); assert.equal(e.counterparty, 'LAVOROREED');
});

test('슈퍼SOL 앱 알림의 카드 결제는 신한카드', () => {
  const r = p('신한카드 승인 4,500원 메가커피', '신한 슈퍼SOL');
  assert.equal(r.institution, '신한카드'); assert.equal(r.instType, 'CARD');
  const b = p('입금 30,000원 홍길동 잔액 100,000원', '신한 슈퍼SOL');
  assert.equal(b.institution, '신한은행'); assert.equal(b.direction, 'IN');
});

test('슈퍼SOL 이름으로 와도 내용이 신한카드 결제면 카드', () => {
  const r = p('신한카드 4,500원 결제 메가커피', '신한 슈퍼SOL');
  assert.equal(r.institution, '신한카드'); assert.equal(r.instType, 'CARD'); assert.equal(r.direction, 'OUT');
});

test('하나카드·현대카드 문자, 잘린 가맹점 이름', () => {
  const h = p('[Web발신]\n하나(1234)박*준님 12/08 21:34 일시불 15,100원 GS25 누적1,234,567원');
  assert.equal(h.institution, '하나카드'); assert.equal(h.instType, 'CARD'); assert.equal(h.counterparty, 'GS25');
  const d = p('[Web발신]\n현대카드 승인\n박*준\n15,100원 일시불\n12/08 21:34\nGS25 역삼점\n누적 1,234,567원');
  assert.equal(d.institution, '현대카드'); assert.equal(d.counterparty, 'GS25 역삼점');
  const k = p('[Web발신]\n신한카드(0099)승인 박*준 29,000원(일시불)12/08 22:10 주식회사 카 누적4,514,352원');
  assert.equal(k.counterparty, '주식회사 카');
});

test('신한카드 앱 알림 (가맹점명: …)', () => {
  const r = p('[신한카드(0099)승인] 박*준\n- 승인금액: 11,900원(일시불)\n- 승인일시: 12/08 10:06\n- 가맹점명: 주식회사 케이티밀리 ...', '신한카드');
  assert.equal(r.amount, 11900); assert.equal(r.institution, '신한카드'); assert.equal(r.counterparty, '주식회사 케이티밀리');
  assert.equal(C.guessCategory(r.counterparty, 'EXPENSE'), '문화·여가');
  const t = p('[신한카드(0099)승인] 박*준\n- 승인금액: 470,000원( 3개월)\n- 승인일시: 12/07 11:15\n- 가맹점명: 연세고운미소치과의원', '신한카드');
  assert.equal(t.amount, 470000); assert.equal(C.guessCategory(t.counterparty, 'EXPENSE'), '의료');
  assert.equal(C.parse('[신한카드]박*준님, 정보변경이 정상처리되었습니다. [신한카드 1544-7000]', '신한카드'), null);
});

test('슈퍼SOL 입출금 알림 (제목 있을 때/없을 때)', () => {
  const o = p('출금\n60,860원 카카오페이 입출금(6373)\n12.08 09:14 잔액  1,015,205원', '신한 슈퍼SOL');
  assert.equal(o.direction, 'OUT'); assert.equal(o.counterparty, '카카오페이'); assert.equal(o.balance, 1015205);
  assert.equal(o.institution, '신한은행'); assert.equal(o.accountHint, '6373');
  const i = p('입금\n207,000원 박병준 입출금(6373)\n12.07 21:01 잔액  1,076,065원', '신한 슈퍼SOL');
  assert.equal(i.direction, 'IN'); assert.equal(i.counterparty, '박병준');
  const n = p('60,860원 카카오페이 입출금(6373)\n12.08 09:14 잔액  1,015,205원', '신한 슈퍼SOL');
  assert.equal(n.direction, null); assert.equal(n.balance, 1015205);
});

test('신한카드 앱 알림 전체 (누적금액·고객센터 번호 포함)', () => {
  const r = p('[신한카드(0099)승인] 박*준\n- 승인금액: 7,400원(일시불)\n- 승인일시: 12/07 11:28\n- 가맹점명: 한국맥도날드유한회사\n- 누적금액: 4,444,752원\n\n[신한카드 1544-7000]', '신한카드');
  assert.equal(r.amount, 7400); assert.equal(r.balance, 4444752); assert.equal(r.counterparty, '한국맥도날드유한회사');
  assert.equal(r.institution, '신한카드'); assert.equal(r.accountHint, '0099');
});

test('디지털온누리 앱 알림', () => {
  const r = p('박병준님, 땡겨요에서 24,000원이 결제되었어요.', '온누리상품권');
  assert.equal(r.amount, 24000); assert.equal(r.direction, 'OUT'); assert.equal(r.counterparty, '땡겨요');
  assert.equal(C.guessCategory(r.counterparty, 'EXPENSE', r.institution), '식비');
});

test('온누리 충전은 이체, 온누리 결제는 지출', () => {
  const bank = p('출금\n90,000원 디지털온누리 입출금(6373)\n12.09 10:00 잔액  925,205원', '신한 슈퍼SOL');
  assert.equal(C.isTopUp(bank, '디지털온누리'), true);
  const chg = p('100,000원이 충전되었어요.', '온누리상품권');
  assert.equal(chg.direction, 'IN'); assert.equal(C.isTopUp(chg, '100,000원이 충전되었어요.'), true);
  const pay = p('박병준님, 땡겨요에서 24,000원이 결제되었어요.', '온누리상품권');
  assert.equal(C.isTopUp(pay, ''), false);
  const shop = p('[신한카드(0099)승인] 박*준\n- 승인금액: 7,400원(일시불)\n- 가맹점명: 맥도날드', '신한카드');
  assert.equal(C.isTopUp(shop, ''), false);
});

test('apps-script.txt 는 apps-script.gs 와 같다 (컴퓨터에서 브라우저로 열어 복사하는 용도)', () => {
  const fs = require('fs'), path = require('path');
  assert.equal(fs.readFileSync(path.join(__dirname, 'apps-script.txt'), 'utf8'), fs.readFileSync(path.join(__dirname, 'apps-script.gs'), 'utf8'));
});

test('현대카드 앱 알림 (실제 형식), 애플페이 지갑 알림은 무시', () => {
  const r = p('박병준 님, 현대 M 승인\n7,600원 일시불, 12/9 11:01\n씨유CU봉선무등점\n누적643,656원', '현대카드');
  assert.equal(r.amount, 7600); assert.equal(r.institution, '현대카드'); assert.equal(r.instType, 'CARD');
  assert.equal(r.counterparty, '씨유CU봉선무등점'); assert.equal(C.guessCategory(r.counterparty, 'EXPENSE'), '편의점');
  assert.equal(C.parse('씨유CU봉선무등점, 광주광역시\n₩7,600', '현대카드'), null);
});

test('선물 카테고리 (카카오 선물하기)', () => {
  assert.ok(C.EXPENSE_CATS.includes('선물'));
  assert.equal(C.guessCategory('주식회사 카', 'EXPENSE'), '선물');
  assert.equal(C.guessCategory('카카오선물하기', 'EXPENSE'), '선물');
  assert.equal(C.guessCategory('주식회사 카페베네', 'EXPENSE'), '카페');
});

test('리드·악기 카테고리', () => {
  assert.ok(C.EXPENSE_CATS.includes('리드·악기'));
  for (const cp of ['LAVOROREED', 'Vandoren', '반도렌 리드', '낙원상가 OO악기', 'D\'Addario Woodwinds']) assert.equal(C.guessCategory(cp, 'EXPENSE'), '리드·악기', cp);
  assert.equal(C.guessCategory('스타벅스', 'EXPENSE'), '카페');
});

test('온누리 충전: 제목 없는 통장 알림은 잔액으로 정하고, 단어 힌트는 출금', () => {
  const b = C.parse('9,300원 온누리충전 입출금(6373)\n12.09 11:23 잔액  1,005,905원', '신한 슈퍼SOL');
  assert.equal(b.direction, null);
  assert.equal(b.dirHint, 'OUT');
  assert.equal(b.balance, 1005905);
  assert.ok(C.isTopUp(Object.assign({}, b, { direction: 'OUT' }), ''));
  const t = C.parse('출금\n9,300원 온누리충전 입출금(6373)\n12.09 11:23 잔액  1,005,905원', '신한 슈퍼SOL');
  assert.equal(t.direction, 'OUT');
  const k = C.parse('[디지털온누리상품권]\n박병준님, 디지털온누리상품권에 10,000원이 충전되었습니다.', '온누리상품권');
  assert.equal(k.amount, 10000);
  assert.equal(k.direction, 'IN');
  assert.equal(k.counterparty, '디지털온누리상품권 충전');
  assert.ok(C.isTopUp(k, '충전'));
});

test('광주상생카드: 결제는 상생카드(페이), 통장 충전 출금은 이체', () => {
  let r = C.parse('[광주은행] 광주상생카드 승인 9,300원 12/09 12:00 무등식당', '광주은행');
  assert.equal(r.institution, '광주상생카드'); assert.equal(r.instType, 'PAY'); assert.equal(r.direction, 'OUT');
  r = C.parse('[광주상생카드] 100,000원 충전되었습니다.', '광주상생카드');
  assert.equal(r.direction, 'IN'); assert.ok(C.isTopUp(r, '충전'));
  const bank = '[광주은행] 출금 93,000원 상생카드충전 잔액 900,000원';
  r = C.parse(bank, '광주은행');
  assert.equal(r.institution, '광주은행'); assert.equal(r.direction, 'OUT'); assert.ok(C.isTopUp(r, bank));
});

test('광주상생 체크카드는 카드, 캐시백은 통장 수입', () => {
  let r = C.parse('[광주은행] 상생체크 승인 15,000원 12/09 13:00 충장로카페', '광주은행');
  assert.equal(r.institution, '광주상생체크카드'); assert.equal(r.instType, 'CARD'); assert.equal(r.direction, 'OUT');
  r = C.parse('[광주은행] 입금 1,500원 상생카드캐시백 잔액 901,500원', '광주은행');
  assert.equal(r.institution, '광주은행'); assert.equal(r.direction, 'IN');
  assert.equal(C.guessCategory(r.counterparty, 'INCOME'), '환급·이자');
  r = C.parse('[광주은행] 광주상생카드 캐시백 1,500원 지급', '광주은행');
  assert.equal(r.instType, 'BANK'); assert.equal(r.direction, 'IN');
});

test('할부 개월 수', () => {
  let r = C.parse('[Web발신]\n신한카드(0099)승인 박*준 300,000원(03개월)12/08 13:24 하이마트 누적1,234,567원');
  assert.equal(r.installment, 3); assert.equal(r.counterparty, '하이마트');
  r = C.parse('현대카드 승인\n박*준\n600,000원 6개월\n12/08 21:34\n애플스토어');
  assert.equal(r.installment, 6); assert.equal(r.counterparty, '애플스토어');
  r = C.parse('KB국민카드 승인 홍*동님 240,000원 무이자12개월 12/08 쿠팡');
  assert.equal(r.installment, 12); assert.equal(r.counterparty, '쿠팡');
  r = C.parse('신한카드(0099)승인 박*준 15,100원(일시불)12/08 21:34 GS25');
  assert.equal(r.installment, undefined);
  assert.equal(C.installmentOf('할부(03)'), 3);
});

test('캡처 글자에서 여러 건 찾기', () => {
  const now = new Date(2026, 11, 11, 15).getTime();
  const day = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
  let r = C.parseCapture('현대카드\n이용내역\n12.08 (월)\n씨유CU봉선무등점\n7,600원\n일시불\n12.05 (금)\n애플스토어\n1,200,000원\n10개월 할부\n12.03\n스타벅스 4,500원', now);
  assert.deepEqual(r.map(x => [x.amount, day(x.time), x.counterparty, x.installment]),
    [[7600, '12/8', '씨유CU봉선무등점', 0], [1200000, '12/5', '애플스토어', 10], [4500, '12/3', '스타벅스', 0]]);
  assert.equal(r[0].institution, '현대카드');
  r = C.parseCapture('할부 이용내역\n노트북 구매\n2026.10.02\n1,200,000원\n10개월 중 3회차\n이번달 결제 120,000원\n남은금액 840,000원', now);
  assert.deepEqual(r.map(x => [x.amount, day(x.time), x.counterparty, x.installment, x.round]), [[1200000, '10/2', '노트북 구매', 10, 3]]);
  r = C.parseCapture('신한카드\n할부 진행 내역\n삼성전자\n2,400,000원\n3/12회\n하이마트\n600,000원\n2/6회', now);
  assert.deepEqual(r.map(x => [x.counterparty, x.installment, x.round, day(x.time), x.dateGuess]),
    [['삼성전자', 12, 3, '10/11', true], ['하이마트', 6, 2, '11/11', true]]);
  r = C.parseCapture('오후 3:12\n카카오페이\n쿠팡\n-32,900원\n12월 9일 21:04\n배달의민족\n-18,000원\n12월 8일 19:30', now);
  assert.deepEqual(r.map(x => [x.amount, day(x.time), x.counterparty]), [[32900, '12/9', '쿠팡'], [18000, '12/8', '배달의민족']]);
  r = C.parseCapture('결제 완료\n가맹점 무등식당\n결제금액 15,000원\n일시불\n2026년 12월 10일 12:31', now);
  assert.deepEqual(r.map(x => [x.amount, day(x.time), x.counterparty]), [[15000, '12/10', '무등식당']]);
});

test('캡처: 카드 명세서 할부 목록과 상세 화면 (실제 화면 글자)', () => {
  const now = new Date(2026, 11, 11, 15).getTime();
  const day = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}`; };
  const list = '11:44\n이용대금명세서\n이용내역\n전체\n일시불\n할부\n크로스핏STB봉선\n153,300원\n2026.10.15 · 본인009* · 할부(3/3)\n' +
    '네이버페이\n36,900원\n2026.11.10 · 본인009* · 할부(2/3)\n연세고운미소치과의원\n156,600원\n2026.12.07 · 본인009* · 할부(2/3)\n꼭! 알아두세요\n이용안내';
  let r = C.parseCapture(list, now);
  assert.deepEqual(r.map(x => [x.counterparty, day(x.time), x.monthly, x.installment, x.round]),
    [['크로스핏STB봉선', '10/15', 153300, 3, 3], ['네이버페이', '11/10', 36900, 3, 2], ['연세고운미소치과의원', '12/7', 156600, 3, 2]]);
  assert.equal(r[0].amount, 459900);
  const detail = '이용대금명세서\n이용내역\n크로스핏STB봉선\n153,300원\n2026.10.15 · 본인009* · 할부(3/3)\n상세 이용내역\n연세고운미소치과의원\n156,600원\n' +
    '거래일\n2026.12.07\n거래구분\n할부(2/3)\n거래금액\n470,000원\n결제금액\n156,600원\n결제 후 잔액\n156,600원\n이용카드\n본인009*\n확인';
  r = C.parseCapture(detail, now);
  assert.deepEqual(r.map(x => [x.counterparty, day(x.time), x.amount, x.installment, x.round]), [['연세고운미소치과의원', '12/7', 470000, 3, 2]]);
  assert.equal(C.installmentOf('할부(2/3)'), 3);
});

test('캡처: 글자 인식이 틀린 할부 표기도 읽기 (앱 안 인식 결과)', () => {
  const now = new Date(2026, 11, 11, 15).getTime();
  const t = '<_ 이용대금명세서                      0\n이용내역\n\n전체    일시불  [일부 ]\n\n크로스핏518봉선                   153,300원\n2026.10.15 ㆍ 본인009?* ㆍ 할부(3/3)\n\n' +
    '네이버페이                          36,900원\n2026.11.10 ㆍ 본인009?* ㆍ 알부(2/3)\n\n이마트 광주점                                                          29,900원\n2026.12.03 ㆍ 본인009?* ㆍ 알부(2/3)\n\n꼭! 알아두세요\n\n이용안내                               스';
  const r = C.parseCapture(t, now);
  assert.deepEqual(r.map(x => [x.counterparty, x.monthly, x.installment, x.round]),
    [['크로스핏518봉선', 153300, 3, 3], ['네이버페이', 36900, 3, 2], ['이마트 광주점', 29900, 3, 2]]);
});

test('온누리 일반결제(카드로 결제)는 할인 없음 표시, 카드 알림과 같은 결제', () => {
  const a = C.parse('결제되었어요\n박병준님, 요쿄우라멘에서 24500원이 일반결제되었어요.', '온누리상품권');
  const b = C.parse('[신한카드(0099)승인] 박*준\n- 승인금액: 24,500원(일시불)\n- 승인일시: 12/17 13:09\n- 가맹점명: 요쿄우라멘...', '신한카드');
  assert.equal(a.generalPay, true); assert.equal(a.amount, 24500); assert.equal(a.counterparty, '요쿄우라멘');
  assert.ok(C.findDuplicate(Object.assign({ id: 2, time: 5000 }, a), [Object.assign({ id: 1, time: 0 }, b)]));
  assert.equal(C.parse('박병준님, 땡겨요에서 24,000원이 결제되었어요.', '온누리상품권').generalPay, undefined);
});

test('삼성 월렛 안드로이드 알림 (₩ 금액)', () => {
  const p = C.parse('₩18,600 결제 완료 주식회사 바리에프엔비(양인제과지점)', '삼성 월렛');
  assert.equal(p.amount, 18600); assert.equal(p.direction, 'OUT'); assert.equal(p.instType, 'WALLET');
  assert.match(p.counterparty, /바리에프엔비/);
});

test('통장에서 카드값 납부 (신한카드 입출금) → 은행 출금, 카드값 표시', () => {
  for (const [t, snd] of [['출금 3,749,714원 신한카드 입출금(6373)\n12.21 18:02 잔액  3,608,208원', '신한 슈퍼SOL'],
                          ['신한 슈퍼SOL\n출금 3,749,714원 신한카드 입출금(6373) 12.21 18:02 잔액  3,608,208원', '']]) {
    const r = C.parse(t, snd);
    assert.equal(r.amount, 3749714); assert.equal(r.direction, 'OUT');
    assert.equal(r.institution, '신한은행'); assert.equal(r.instType, 'BANK'); assert.equal(r.cardBill, true);
    assert.equal(r.balance, 3608208);
  }
  // 슈퍼SOL로 온 카드 승인은 그대로 카드
  const c = C.parse('[신한카드(0099)승인] 박*준 - 승인금액: 18,600원(일시불) 누적 1,000,000원', '신한 슈퍼SOL');
  assert.equal(c.instType, 'CARD'); assert.ok(!c.cardBill);
});


test('통장 끝 4자리 읽기', () => {
  assert.equal(C.acctTail('출금 233,066원 박병준 입출금(7941)\n12.23 09:31 잔액  0원'), '7941');
  assert.equal(C.acctTail('[Web발신]\n[신한은행]12/23 09:31\n110-***-687941\n출금 233,066'), '7941');
  assert.equal(C.acctTail('[Web발신]\n[신한은행]12/23 09:31 110-322-766373 입금 1,000'), '6373');
  assert.equal(C.acctTail('입금 1원 카카오'), null);
  const r = C.parse('출금 233,066원 박병준 입출금(7941)\n12.23 09:31 잔액  0원', '신한 슈퍼SOL');
  assert.equal(r.instType, 'BANK');
});

test('신한카드 SOL페이 정기결제: 회원님의 아파트 관리비', () => {
  const r = C.parse('[신한카드]\n신한카드(0099)승인 회원님의 아파트 관리비 131,930원이 정상 승인되었습니다.', '신한 SOL페이');
  assert.equal(r.amount, 131930); assert.equal(r.instType, 'CARD'); assert.equal(r.institution, '신한카드');
  assert.equal(r.counterparty, '아파트 관리비');
  assert.equal(C.guessCategory(r.counterparty, 'EXPENSE', r.institution), '주거·통신');
});

test('하나Pay 결제 알림 (누적이용금액)', () => {
  const r = C.parse('(결제) 40,000원 (주)대창석유운암주유소 / 신용(일시불,7*1*) / 12.26 09:07 / 누적이용금액 427,300원', '하나Pay');
  assert.equal(r.amount, 40000); assert.equal(r.institution, '하나카드'); assert.equal(r.instType, 'CARD');
  assert.equal(r.counterparty, '주식회사 대창석유운암주유소');
});

test('직접 넣은 카드 이름 정리', () => {
  assert.equal(C.cardName('신한'), '신한카드'); assert.equal(C.cardName('비씨'), 'BC카드');
  assert.equal(C.cardName('하나'), '하나카드'); assert.equal(C.cardName('현금'), null);
  assert.equal(C.cardName('신한체크'), null); assert.equal(C.cardName('카드'), null);
});

test('Automate 패키지 이름으로 온 알림', () => {
  assert.equal(C.appName('com.samsung.android.spay'), '삼성 월렛');
  assert.equal(C.appName('com.shcard.smartpay'), '신한 SOL페이');
  assert.equal(C.appName('com.shinhan.sbanking'), '신한 슈퍼SOL');
  const w = C.parse('₩40,000 결제 완료 (주)대창석유운암주유소', 'com.samsung.android.spay');
  assert.equal(w.amount, 40000); assert.equal(w.institution, '삼성페이');
  const h = C.parse('(결제) 40,000원 (주)대창석유운암주유소 / 신용(일시불,7*1*) / 12.26 09:07 / 누적이용금액 427,300원', 'com.hanaskcard.paycla');
  assert.equal(h.institution, '하나카드');
  const b = C.parse('출금 16,000원 카카오페이 입출금(6373) 12.25 00:16 잔액 1,453,746원', 'com.shinhan.sbanking');
  assert.equal(b.institution, '신한은행'); assert.equal(b.instType, 'BANK');
});

test('광주은행BC카드 지역화폐(상생카드) 충전·결제 문자', () => {
  const a = C.parse('[Web발신]\n광주BC 체크6638\n박병*님\n01/01 21:16\n일시불 18,850원\n충전잔액 481,150원\n지에스25 사직', '광주은행BC카드');
  assert.equal(a.institution, '광주상생카드'); assert.equal(a.instType, 'PAY'); assert.equal(a.direction, 'OUT');
  assert.equal(a.amount, 18850); assert.equal(a.counterparty, '지에스25 사직'); assert.equal(a.balance, 481150);
  const b = C.parse('[Web발신]\n[광주카드] 지역화폐 충전 안내\n박병*님 체크6638\n01/01 11:56\n충전 438,354\n잔액 500,000', '광주은행BC카드');
  assert.equal(b.institution, '광주상생카드'); assert.equal(b.direction, 'IN'); assert.equal(b.amount, 438354);
  assert.equal(b.counterparty, '지역화폐 충전'); assert.ok(C.isTopUp(b, '충전'));
});
