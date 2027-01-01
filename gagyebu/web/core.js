/*
 * 알림가계부 핵심 로직 (안드로이드 core/ 의 Kotlin 코드와 같은 규칙)
 *  - parse(): 은행·카드 문자에서 금액/들어옴·나감/기관/가맹점 뽑기
 *  - isDuplicate / findDuplicate: 같은 거래의 여러 알림 합치기
 *  - isTransferPair / findTransferPartner / isSelfTransfer: 내 계좌끼리 옮긴 돈
 *  - guessCategory
 */
(function (root) {
  'use strict';

  const IN = 'IN', OUT = 'OUT';
  const BANK = 'BANK', CARD = 'CARD', PAY = 'PAY', WALLET = 'WALLET', UNKNOWN = 'UNKNOWN';
  const KIND = { EXPENSE: '지출', INCOME: '수입', TRANSFER: '이체' };

  function inst(name, type, ...aliases) { return { name, type, aliases: [name, ...aliases] }; }

  const INSTITUTIONS = [
    inst('KB국민카드', CARD, '국민카드', 'KB카드', 'KB국민체크', '국민체크', 'KB Pay', 'KB페이'),
    inst('신한카드', CARD, '신한체크', 'SOL페이', '신한해외', '신한 SOL페이', '신한SOL페이', '쏠페이'),
    inst('삼성카드', CARD),
    inst('현대카드', CARD),
    inst('롯데카드', CARD),
    inst('우리카드', CARD, '우리체크'),
    inst('하나카드', CARD, '하나체크'),
    inst('BC카드', CARD, '비씨카드', 'BC 카드'),
    inst('NH농협카드', CARD, '농협카드', 'NH카드', 'NH체크', '농협체크'),
    inst('IBK기업카드', CARD, '기업카드', 'IBK카드'),
    inst('씨티카드', CARD),
    inst('카카오뱅크', BANK, '카뱅', 'kakaobank'),
    inst('토스뱅크', BANK),
    inst('케이뱅크', BANK, 'K뱅크'),
    inst('KB국민은행', BANK, '국민은행', 'KB스타뱅킹', '[KB]', 'KB국민'),
    inst('신한은행', BANK, '신한SOL', '슈퍼SOL', 'SOL뱅크', '[신한]', '신한'),
    inst('우리은행', BANK, '우리WON', '[우리]'),
    inst('하나은행', BANK, '[하나]', '하나'),
    inst('NH농협은행', BANK, '농협은행', 'NH농협', '농협', '[NH]'),
    inst('IBK기업은행', BANK, '기업은행', 'IBK'),
    inst('SC제일은행', BANK, 'SC제일', '제일은행'),
    inst('새마을금고', BANK, 'MG새마을금고'),
    inst('우체국', BANK),
    inst('신협', BANK),
    inst('수협', BANK),
    inst('부산은행', BANK, 'BNK부산'),
    inst('경남은행', BANK, 'BNK경남'),
    inst('iM뱅크', BANK, '대구은행', 'DGB'),
    inst('광주상생체크카드', CARD, '상생체크'),
    inst('광주상생카드', PAY, '광주상생', '상생카드'),
    inst('광주은행', BANK),
    inst('전북은행', BANK),
    inst('제주은행', BANK),
    inst('씨티은행', BANK),
    inst('카카오페이', PAY, '카카오페이머니', 'kakaopay'),
    inst('토스', PAY, 'toss'),
    inst('네이버페이', PAY, 'N페이', 'Npay'),
    inst('페이코', PAY, 'PAYCO'),
    inst('온누리상품권', PAY, '온누리', '디지털온누리'),
    inst('삼성페이', WALLET, 'Samsung Pay', '삼성월렛', '삼성 월렛'),
  ];
  // 은행 이름으로 온 카드 결제(예: '신한(0099)해외승인', 슈퍼SOL 알림)는 같은 금융그룹 카드로 본다
  const CARD_OF = { '신한은행': '신한카드', 'KB국민은행': 'KB국민카드', '우리은행': '우리카드', '하나은행': '하나카드',
    'NH농협은행': 'NH농협카드', 'IBK기업은행': 'IBK기업카드', '씨티은행': '씨티카드' };
  const BY_NAME = Object.fromEntries(INSTITUTIONS.map(i => [i.name, i]));
  const ALL_ALIASES = INSTITUTIONS.flatMap(i => i.aliases).sort((a, b) => b.length - a.length);

  function findInstitution(text) {
    const t = text.toLowerCase();
    let best = null, bestIdx = Infinity, bestLen = 0;
    for (const i of INSTITUTIONS) {
      for (const a of i.aliases) {
        const idx = t.indexOf(a.toLowerCase());
        if (idx < 0) continue;
        if (idx < bestIdx || (idx === bestIdx && a.length > bestLen)) { best = i; bestIdx = idx; bestLen = a.length; }
      }
    }
    return best;
  }

  function isInstitutionName(text) {
    const t = text.trim();
    return INSTITUTIONS.some(i => i.aliases.some(a => a.toLowerCase() === t.toLowerCase())) ||
      /(은행|카드|페이|뱅크)$/.test(t);
  }

  // ---------- 분석 ----------

  const NOT_A_TRANSACTION = ['예정', '청구', '명세서', '광고', '한도', '거절', '실패', '잔액부족', '잔액 부족',
    '인증번호', '미납', '결제일', '납부일', '이벤트', '당첨'];
  const NUM = '\\d{1,3}(?:,\\d{3})+|\\d+';
  const BALANCE = new RegExp(`(잔액|잔고|누적|누계|사용가능|이용가능)\\s*(?:이용)?\\s*(?:금액)?\\s*[:：]?\\s*(-?(?:${NUM}))\\s*원?`, 'g');
  const DATE_TIME = [
    /\d{2,4}[./-]\d{1,2}[./-]\d{1,2}/g,
    /\d{1,2}월\s*\d{1,2}일/g,
    /\d{1,2}\/\d{1,2}/g,
    /\d{1,2}:\d{2}(?::\d{2})?/g,
  ];
  const HINT_PAREN = /\((\d{3,4})\)/g;
  const HINT_MASK = /(?:^|[^\d*])(\d\*\d\*)(?![\d*])/;
  const HINT_TAIL = /끝자리\s*(\d{3,4})/;
  const ACCOUNT_NO = /[\d*]*\*[\d*]+|\d{2,}-[\d*]{2,}(?:-[\d*]+)*/g;
  const AMOUNT_WON = new RegExp(`(${NUM})\\s*원`, 'g');
  const AMOUNT_KRW = new RegExp(`KRW\\s*(${NUM})`, 'g');
  // '₩18,600 결제 완료'(삼성 월렛). 결제·승인 같은 말이 없는 '가맹점 ₩7,600'(애플페이 지갑)은 읽지 않는다
  const AMOUNT_WON_SIGN = new RegExp(`[₩￦]\\s*(${NUM})`, 'g');
  const AMOUNT_AFTER_WORD = /(?:입금|출금|이체|승인|결제|송금|금액|충전|일시불)\s*[:：]?\s*(\d{1,3}(?:,\d{3})+|\d{3,})/;
  const SENT_TO_ME = /님(?:이|께서)[^\n]{0,25}?(보냈|송금|이체)/;
  const IN_WORDS = /받았|받기\s*완료|들어왔|환불|충전|캐시백|이자\s*지급/;
  const OUT_WORDS = /승인|결제|보냈|송금|이체|사용|납부|구매|인출|출금/;
  const CARD_WORDS = /승인|일시불|할부|체크카드|신용카드|해외취소/;
  // 할부 개월: '3개월', '(03개월)', '할부 3', '할부(03)', '무이자3개월' → 3 (일시불·1개월이면 0)
  function installmentOf(text) {
    const t = String(text || '');
    if (/일시불/.test(t)) return 0;
    const rn = /할부\s*\(\s*\d{1,2}\s*\/\s*(\d{1,2})\s*\)/.exec(t);    // 명세서 '할부(2/3)' → 3개월
    if (rn) { const n = parseInt(rn[1], 10); return n >= 2 && n <= 60 ? n : 0; }
    const m = /할부\s*\(?\s*0?(\d{1,2})\s*(?:개월)?/.exec(t) || /(\d{1,2})\s*개월/.exec(t);
    const n = m ? parseInt(m[1], 10) : 0;
    return n >= 2 && n <= 60 ? n : 0;
  }

  // 해외 결제: 'CAD 50.00', 'USD12.5', '241.53 유로' → 원화는 대략 환율로 어림 (앱에서 누적 차이로 다시 맞춤)
  const FNUM = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
  const RATE = { USD: 1400, CAD: 1000, EUR: 1600, JPY: 9.3, CNY: 195, GBP: 1850, AUD: 920, NZD: 830, HKD: 180,
    SGD: 1080, THB: 42, PHP: 24, TWD: 44, CHF: 1750, MXN: 75, TRY: 35, VND: 0.055, IDR: 0.088, MYR: 330, AED: 380 };
  const CUR_WORD = { '달러': 'USD', '유로': 'EUR', '엔': 'JPY', '위안': 'CNY', '파운드': 'GBP', '바트': 'THB' };
  const CODES = Object.keys(RATE).join('|');
  const FOREIGN_CODE = new RegExp(`(?:^|[^A-Za-z])(${CODES})\\s*(${FNUM})`);
  const FOREIGN_WORD = new RegExp(`(${FNUM})\\s*(${Object.keys(CUR_WORD).join('|')})(?![가-힣])`);
  const COUNTRY = /\([A-Z]{2}\)/g;
  function findForeign(s) {
    let m = FOREIGN_CODE.exec(s);
    if (m) return { cur: m[1], value: parseFloat(m[2].replace(/,/g, '')), match: m[0] };
    m = FOREIGN_WORD.exec(s);
    if (m) return { cur: CUR_WORD[m[2]], value: parseFloat(m[1].replace(/,/g, '')), match: m[0] };
    return null;
  }
  const PERSON = /([가-힣A-Za-z0-9]{2,20}?)\s*님\s*(?:에게|께|한테|이|께서|으로부터|으로|의)/;
  const STOP_WORDS = new Set(['승인', '취소', '승인취소', '일시불', '할부', '개월', '입금', '출금', '이체', '송금', '결제',
    '완료', '잔액', '누적', '체크', '신용', '사용', '금액', '원', '님', '알림', '거래', '내역',
    '통장', '계좌', '해외', '국내', 'KRW', '정상', '내', '나의', '에게', '으로', '로',
    '보냈어요', '받았어요', '했어요', '했습니다', '되었습니다', '됐어요', '입니다', '있어요',
    '입금되었습니다', '출금되었습니다', '승인되었습니다', '결제되었습니다', '자동이체',
    '보낸', '받은', '분', '사람', '충전', '환불', '카드', 'Web발신', 'web발신']);

  const toMoney = s => { const n = parseInt(String(s).replace(/,/g, ''), 10); return isNaN(n) ? null : n; };
  const firstMatch = (re, s) => { re.lastIndex = 0; const m = re.exec(s); re.lastIndex = 0; return m; };

  function stripWeb(s) { return s.replace(/\[Web발신\]/g, ' ').replace(/\(Web발신\)/g, ' '); }

  /** 문자 앱 문자를 금융 문자로 볼지 (개인 문자 제외) */
  function isFinanceText(sender, text) {
    return /web발신/i.test(text) || !!findInstitution(sender || '') || !!findInstitution(text);
  }

  // 통장 끝 4자리: '입출금(7941)' 또는 문자 '110-***-687941' → '7941'
  function acctTail(text) {
    const t = String(text || '');
    const m = /\((\d{4})\)/.exec(t);
    if (m) return m[1];
    const n = /\d{2,3}-[\d*]{2,}-[\d*]*?(\d{4})(?!\d)/.exec(t);
    return n ? n[1] : null;
  }

  // Automate 앱은 보낸 앱을 패키지 이름(com.shcard.smartpay)으로 보낸다 → 앱 이름으로
  const PKG = [[/shcard/i, '신한 SOL페이'], [/shinhan/i, '신한 슈퍼SOL'], [/spay|samsung.*wallet/i, '삼성 월렛'],
    [/hana.*card|hanaskcard/i, '하나카드'], [/onnuri|komsco/i, '디지털온누리'], [/kakaopay/i, '카카오페이'], [/messag|mms|sms/i, '']];
  function appName(sender) {
    const t = String(sender || '').trim();
    if (!/^[a-z][\w]*(\.[\w]+)+$/i.test(t)) return t;
    const m = PKG.find(([r]) => r.test(t));
    return m ? m[1] : t;
  }

  function parse(text, sender) {
    sender = appName(sender);
    if (!isFinanceText(sender, text)) return null;
    const full = stripWeb(sender + '\n' + text);
    if (NOT_A_TRANSACTION.some(w => full.includes(w))) return null;

    const bm = firstMatch(BALANCE, full);
    const balance = bm ? toMoney(bm[2]) : null;
    let work = full.replace(BALANCE, ' ');

    const hp = firstMatch(HINT_PAREN, work);
    const ht = HINT_TAIL.exec(work);
    const hm = HINT_MASK.exec(work);
    const hint = hp ? hp[1] : ht ? ht[1] : hm ? hm[1] : null;

    const fx = findForeign(work);
    if (fx) work = work.replace(fx.match, ' ');
    for (const r of DATE_TIME) work = work.replace(r, ' ');
    work = work.replace(HINT_PAREN, ' ').replace(ACCOUNT_NO, ' ');

    const am = firstMatch(AMOUNT_WON, work) || firstMatch(AMOUNT_KRW, work) || AMOUNT_AFTER_WORD.exec(work) ||
      (/결제|승인|취소|환불|입금|출금/.test(work) ? firstMatch(AMOUNT_WON_SIGN, work) : null);
    let amount = am ? toMoney(am[1]) : null;
    let foreign = null;
    if ((!amount || amount <= 0) && fx && fx.value > 0) {
      amount = Math.max(1, Math.round(fx.value * RATE[fx.cur]));
      foreign = { cur: fx.cur, value: fx.value };
    }
    if (!amount || amount <= 0) return null;

    // 보낸 곳이 '신한 슈퍼SOL'(은행)이어도 내용에 '신한카드'가 있으면 카드로
    const iS = findInstitution(sender), iT = findInstitution(text);
    // 통장 입출금 알림('3,749,714원 신한카드 입출금(6373) … 잔액')에 카드 이름이 있으면 카드값을 낸 것: 은행 쪽으로 둔다
    const bankFmt = balance != null && /잔액|입출금/.test(text) && !CARD_WORDS.test(full);
    let i = (iS && iT && CARD_OF[iS.name] === iT.name && !bankFmt) ? iT : (iS || iT);
    // '[광주은행] 광주상생카드 승인…'처럼 은행 이름이 같이 와도 상생카드로 본다
    // (통장 입출금 알림에 '상생카드충전'이라고만 적힌 건 통장 쪽이라 그대로 둔다)
    // 체크카드는 통장에서 바로 나가고(캐시백은 나중에 통장으로), 선불카드는 미리 넣어 둔 돈에서 나간다
    // 캐시백 알림은 통장으로 들어오는 돈이라 은행 쪽으로 둔다
    // 광주은행BC카드 문자: '[광주카드] 지역화폐 충전 안내', '광주BC 체크6638 … 충전잔액 481,150원' → 충전해 둔 지역화폐(상생카드)에서 나감
    const SS = /상생카드|광주상생|상생체크|지역화폐|\[광주카드\]|광주BC/;
    if ((SS.test(sender) || (SS.test(text) && !/입금|출금/.test(text.replace(/입출금/g, '')))) && !/캐시백/.test(text)) {
      const st = sender + ' ' + text;
      i = BY_NAME[/상생체크/.test(st) || (/체크/.test(st) && !/충전|지역화폐/.test(st)) ? '광주상생체크카드' : '광주상생카드'];
    }
    // 들어옴/나감을 못 찾았어도 잔액이 있으면 넘긴다 (앱이 직전 잔액과 비교해서 정함)
    const d = direction(full, i, balance != null) || (balance != null ? { dir: null, cancel: false } : null);
    if (!d) return null;

    const isCardTx = (i && i.type === CARD) || CARD_WORDS.test(full);
    let type, name = i ? i.name : '기타';
    if (!i) type = isCardTx ? CARD : UNKNOWN;
    else if (i.type === BANK && isCardTx && (d.dir === OUT || d.cancel)) {
      type = CARD;
      if (CARD_OF[i.name]) name = CARD_OF[i.name];
    } else type = i.type;

    const r = {
      amount, direction: d.dir, institution: name, instType: type,
      counterparty: counterparty(text) || (d.dir === IN && /캐시백/.test(text) ? '캐시백' : ''), balance, accountHint: hint, isCancel: d.cancel,
    };
    if (foreign) r.foreign = foreign;
    if (name === '광주상생카드' && d.dir === IN && !d.cancel && /충전/.test(text)) r.counterparty = '지역화폐 충전';
    // 통장에서 카드사로 나간 돈 = 카드값 납부 (카드로 쓴 돈은 이미 지출로 들어가 있으니 지출로 또 세지 않는다)
    if (type === BANK && d.dir === OUT && bankFmt && INSTITUTIONS.some(x => x.type === CARD && x.aliases.some(a => text.includes(a))))
      r.cardBill = true;
    if (type === CARD) { const n = installmentOf(text); if (n) r.installment = n; }
    if (d.hint) r.dirHint = d.hint;
    // 온누리 앱으로 '일반결제'(연결한 카드로 결제)면 상품권 할인이 없고, 카드 알림도 따로 온다
    if (/일반\s*결제/.test(text)) r.generalPay = true;
    return r;
  }

  function direction(full, i, hasBalance) {
    const t = full.replace(/입출금/g, '');
    if (t.includes('취소')) return { dir: IN, cancel: true };
    if ((i && i.type === CARD) || CARD_WORDS.test(t)) return { dir: OUT, cancel: false };
    const iIn = t.indexOf('입금'), iOut = t.indexOf('출금');
    if (iIn >= 0 || iOut >= 0) {
      return { dir: (iOut < 0 || (iIn >= 0 && iIn < iOut)) ? IN : OUT, cancel: false };
    }
    let guess = null;
    // 통장에서 '충전'은 돈이 빠져나가 다른 곳(페이·상품권)을 채운 것
    if (i && i.type === BANK && /충전/.test(t)) guess = OUT;
    else if (SENT_TO_ME.test(t) || IN_WORDS.test(t)) guess = IN;
    else if (OUT_WORDS.test(t)) guess = OUT;
    // 입금/출금 표시 없는 통장 알림에 잔액이 있으면 단어보다 잔액 비교를 믿는다 (앱이 정함)
    if (i && i.type === BANK && hasBalance) return { dir: null, cancel: false, hint: guess };
    return guess ? { dir: guess, cancel: false } : null;
  }

  // 앱 알림처럼 '가맹점명: OOO' 으로 적혀 오면 그 값을 쓴다
  const LABELED = /(?:가맹점명|가맹점|사용처|이용가맹점|거래처|받는\s*분|보낸\s*분)\s*[:：]\s*([^\n]+)/;
  // 슈퍼SOL: '60,860원 카카오페이 입출금(6373)' → 금액 다음, 계좌 이름(끝자리) 앞이 상대방
  const AMT_NAME_ACCT = /\d[\d,]*원\s+([^\s\n]+(?:\s[^\s\n(]+)?)\s+[^\s\n()]+\(\d{3,6}\)/;
  function counterparty(text) {
    const body = stripWeb(text);
    const lm = LABELED.exec(body);
    if (lm) {
      const v = lm[1].replace(/\s*(\.\.\.|…)\s*$/, '').replace(/\s+/g, ' ').trim().slice(0, 30);
      if (v) return v;
    }
    const mb = /회원님의\s+([^\n]+?)\s*\d[\d,]*원/.exec(body);   // '회원님의 아파트 관리비 131,930원이 정상 승인'
    if (mb && mb[1].trim()) return mb[1].trim().slice(0, 30);
    const pa = /([가-힣A-Za-z0-9&]+)에서\s*\d[\d,]*원/.exec(body);   // '땡겨요에서 24,000원이 결제'
    if (pa && !isInstitutionName(pa[1])) return pa[1];
    const ch = /([가-힣A-Za-z0-9]+)에\s*\d[\d,]*원이?\s*충전/.exec(body);   // '디지털온누리상품권에 10,000원이 충전'
    if (ch) return ch[1] + ' 충전';
    const an = AMT_NAME_ACCT.exec(body);
    if (an && !/^(입금|출금|이체)$/.test(an[1])) return an[1].trim();
    const pm = PERSON.exec(body);
    if (pm && !isInstitutionName(pm[1]) && !STOP_WORDS.has(pm[1])) return pm[1];

    let work = body.replace(BALANCE, ' ');
    const fx = findForeign(work);
    if (fx) work = work.replace(fx.match, ' ');
    work = work.replace(/([가-힣]+)\(([A-Za-z]+)\)(\d+)/g, '$2$3').replace(COUNTRY, ' ');
    for (const r of DATE_TIME) work = work.replace(r, ' ');
    work = work.replace(HINT_PAREN, ' ').replace(ACCOUNT_NO, ' ').replace(AMOUNT_WON, ' ').replace(AMOUNT_KRW, ' ').replace(AMOUNT_WON_SIGN, ' ');
    work = work.replace(/\[[^\]]*]/g, ' ');
    for (const a of ALL_ALIASES) work = work.split(a).join(' ');
    // 대소문자 무시 제거 (kakaopay 등)
    for (const a of ALL_ALIASES) work = work.replace(new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ');
    work = work.replace(/무이자|부분무이자|할부\s*\(?\s*\d{0,2}\s*(?:개월)?\)?|\(?\d{1,2}\s*개월\)?/g, ' ');
    for (const w of ['해외승인', '해외취소', '승인취소', '승인', '일시불', '입출금', '입금', '출금', '체크', '님']) work = work.split(w).join(' ');

    // '주식회사 카'처럼 잘린 이름은 한 덩어리로 (카드사가 가맹점 이름을 잘라서 보냄)
    work = work.replace(/(주식회사|유한회사|\(주\))\s*([가-힣A-Za-z0-9]+)/g, (m, a, b) => '주식회사_' + b);
    const lines = work.split('\n').map(line =>
      line.split(/[\s()<>:：,/·|→←\-~"'.]+/).map(s => s.trim().replace(/^주식회사_/, '주식회사 ')).filter(tok =>
        tok.length >= 2 && !STOP_WORDS.has(tok) && !tok.includes('*') &&
        !/^[\d,]+$/.test(tok) && !/^\d+(개월|원)$/.test(tok) &&
        !tok.endsWith('했어요') && !tok.endsWith('습니다') && !tok.endsWith('어요'))
    ).filter(l => l.length);
    if (!lines.length) return null;
    const s = lines[lines.length - 1].slice(0, 3).join(' ').slice(0, 30).trim();
    return s || null;
  }

  // ---------- 중복·이체 ----------

  const DUP_WINDOW_MS = 5 * 60000;
  const TRANSFER_WINDOW_MS = 10 * 60000;

  function isDuplicate(a, b) {
    if (a.manual || b.manual) return false;
    if (a.amount !== b.amount || a.direction !== b.direction) return false;
    if (Math.abs(a.time - b.time) > DUP_WINDOW_MS) return false;
    if (a.institution === b.institution) {
      if (a.balance != null && b.balance != null && a.balance !== b.balance) return false;
      if (a.accountHint != null && b.accountHint != null && a.accountHint !== b.accountHint) return false;
      return true;
    }
    const types = new Set([a.instType, b.instType]);
    const is = (x, y) => types.size === 2 && types.has(x) && types.has(y);
    if (types.has(WALLET) || types.has(UNKNOWN)) return true;
    if (is(CARD, BANK)) return true;
    if (is(PAY, CARD)) return true;
    if (is(PAY, BANK)) return a.direction === OUT;
    return false;
  }

  function closest(list, t) {
    let best = null;
    for (const x of list) if (!best || Math.abs(x.time - t) < Math.abs(best.time - t)) best = x;
    return best;
  }

  function findDuplicate(n, existing) {
    return closest(existing.filter(x => x.id !== n.id && x.dupOf == null && x.pairId == null && isDuplicate(n, x)), n.time);
  }

  function person(cp) {
    const c = (cp || '').trim();
    if (!c) return null;
    if (isInstitutionName(c) || findInstitution(c)) return null;
    if (!/^[가-힣]{2,5}$/.test(c)) return null;
    return c;
  }
  const sameName = (a, b) => a.includes(b) || b.includes(a);

  function isTransferPair(a, b, myName) {
    if (a.manual || b.manual) return false;
    if (a.amount !== b.amount || a.direction === b.direction) return false;
    if (Math.abs(a.time - b.time) > TRANSFER_WINDOW_MS) return false;
    if (a.dupOf != null || b.dupOf != null || a.pairId != null || b.pairId != null) return false;
    if (a.isCancel || b.isCancel) return false;
    const ok = t => t === BANK || t === PAY;
    if (!ok(a.instType) || !ok(b.instType)) return false;
    if (a.institution === b.institution &&
      (a.accountHint == null || b.accountHint == null || a.accountHint === b.accountHint)) return false;
    const pa = person(a.counterparty), pb = person(b.counterparty);
    if (pa && pb && !sameName(pa, pb)) return false;
    const me = (myName || '').trim();
    if (me) {
      if (pa && !sameName(pa, me)) return false;
      if (pb && !sameName(pb, me)) return false;
    }
    return true;
  }

  function findTransferPartner(n, existing, myName) {
    return closest(existing.filter(x => x.id !== n.id && isTransferPair(n, x, myName)), n.time);
  }

  /** 짝이 없어도, 보낸/받는 사람이 나면 내 계좌끼리 옮긴 돈 (예: 카카오페이 → 내 은행, 카카오페이 쪽 문자는 없음) */
  // 선불·상품권 충전: 통장에서 온누리상품권 사러 나간 돈, 페이 앱에 '충전'으로 들어온 돈은
  // 쓴 돈이 아니라 내 돈을 옮긴 것(이체). 실제 사용은 그 앱의 결제 알림으로 따로 잡힌다.
  const TOPUP_TARGET = /온누리|조폐공사|KOMSCO|상생카드|광주상생/i;

  // ---------- 캡처(스크린샷) 글자에서 내역 찾기 ----------
  // 아이폰 단축어 '이미지에서 텍스트 추출'로 뽑은 글자. 한 장에 여러 건이 있을 수 있어서
  // 금액을 기준으로 나누고, 그 주변 줄에서 날짜·가게 이름·할부 개월·회차를 찾는다. 앱에서 사람이 확인하고 넣는다.
  const CAP_AMT = /(?:₩\s*)?(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d{4,8})(?![\d,])\s*(원)?/;
  const CAP_SKIP = /누적|합계|총\s*(?:액|금액|이용|결제)|소계|잔액|잔여|남은|청구|예정|한도|이번\s*달|월\s*납입|납부할|회차|수수료|이자|포인트|적립|캐시백|이용\s*가능|최소|연회비/;
  const CAP_NOT_NAME = /^(승인|일시불|할부|결제|결제\s*완료|완료|카드|내역|이용\s*내역|이용|상세|취소|승인\s*취소|국내|해외|체크|신용|금액|결제\s*금액|승인\s*금액|가맹점|가맹점명|이용\s*금액|합계|전체|오늘|어제|더보기|확인|닫기|일시불\/할부|\d+개월|무이자)$/;
  function capDate(t, now) {
    let m, y, mo, d;
    if ((m = /(20\d{2})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(\d{1,2})/.exec(t))) [y, mo, d] = [+m[1], +m[2], +m[3]];
    else if ((m = /(20\d{2})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(t))) [y, mo, d] = [+m[1], +m[2], +m[3]];
    else if ((m = /(?<!\d)(\d{2})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(\d{1,2})(?!\d)/.exec(t))) [y, mo, d] = [2000 + +m[1], +m[2], +m[3]];
    else if ((m = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(t)) || (m = /(?<![\d.,])(\d{1,2})\s*[.\/]\s*(\d{1,2})(?![\d,]|\s*원|\s*회)/.exec(t))) [mo, d] = [+m[1], +m[2]];
    else return null;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const n = new Date(now);
    if (!y) { y = n.getFullYear(); if (new Date(y, mo - 1, d) > n) y--; }
    return new Date(y, mo - 1, d, 12).getTime();
  }
  function capName(line) {
    let t = line.replace(CAP_AMT, ' ').replace(/(20\d{2}|\d{2})?\s*[.\/-]?\s*\d{1,2}\s*[.\/]\s*\d{1,2}(\s*\(?[월화수목금토일]\)?)?/g, ' ')
      .replace(/\d{1,2}\s*:\s*\d{2}(\s*:\s*\d{2})?/g, ' ').replace(/\d{1,2}\s*월\s*\d{1,2}\s*일/g, ' ')
      .replace(/(?:본인|가족)\s*\d*\**|·|•/g, ' ').replace(/무이자|일시불|할부\s*\(?\s*\d{0,2}\s*(?:개월)?\)?|\(?\d{1,2}\s*개월\)?|승인|결제|완료/g, ' ').replace(/\s+/g, ' ').trim();
    t = t.replace(/^(?:가맹점명?|사용처|이용처|상호명?|거래처|결제처)\s*[:：]?\s*/, '');
    if (/회차|개월|\d\s*\/\s*\d+\s*회|^중\b|할부\s*\(\s*\d+\s*\//.test(line)) return '';
    if (!/[가-힣A-Za-z]{2,}/.test(t) || CAP_NOT_NAME.test(t) || t.length > 30) return '';
    const fi = findInstitution(t);
    if (fi && fi.type !== PAY && fi.name.replace(/카드|은행/, '').length >= t.replace(/카드|은행|\s/g, '').length) return '';
    return t;
  }
  // 직접 넣은 결제 수단 이름 '신한', '비씨', '하나' → '신한카드', 'BC카드', '하나카드'
  function cardName(t) {
    t = String(t || '').replace(/\s+/g, '');
    if (t.length < 2 || /체크/.test(t)) return null;
    for (const x of INSTITUTIONS) if (x.type === CARD && [x.name, ...x.aliases].some(a => a.replace(/\s+/g, '') === t || a.startsWith(t))) return x.name;
    return null;
  }
  function capInst(lines) {
    // 화면 제목 쪽(첫 금액 바로 위 가게 이름 줄은 빼고)에 있는 이름만 결제 수단으로 본다
    const first = lines.findIndex(l => { const m = CAP_AMT.exec(l); return m && (m[2] || /,/.test(m[1])); });
    const head = findInstitution(lines.slice(0, Math.min(4, Math.max(0, (first < 0 ? lines.length : first) - 1))).join(' '));
    if (head) return head;
    for (const l of lines) { const i = findInstitution(l); if (i && (i.type === CARD || i.type === BANK)) return i; }
    return null;
  }
  function parseCapture(text, now) {
    now = now || Date.now();
    // 글자 인식이 자주 틀리는 것 바로잡기: '알부(2/3)' → '할부(2/3)'
    text = String(text || '').replace(/[알활할]\s?부\s*\(/g, '할부(').replace(/[ㆍ•·]/g, ' · ');
    let lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    // 상세 화면(거래일·거래구분·거래금액·결제금액…)이면 그 한 건만: 뒤에 비친 목록은 버린다
    const hd = lines.findIndex(l => /상세\s*이용\s*내역|상세\s*내역/.test(l));
    if (hd >= 0 || lines.some(l => /^(거래|이용|승인)\s*금액/.test(l))) {
      const sec = hd >= 0 ? lines.slice(hd + 1) : lines;
      const amts = sec.filter(l => !/잔액/.test(l)).map(l => CAP_AMT.exec(l)).filter(m => m && (m[2] || /,/.test(m[1]))).map(m => parseInt(m[1].replace(/,/g, ''), 10));
      if (amts.length) {
        const all = sec.join('\n');
        let time = null; for (const l of sec) { time = capDate(l, now); if (time) break; }
        const rn = /할부\s*\(\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*\)/.exec(all);
        const months = rn ? +rn[2] : installmentOf(all);
        let name = ''; for (const l of sec) { if (/^(거래|이용|승인|결제)/.test(l)) continue; name = capName(l); if (name) break; }
        const inst = capInst(lines);
        return [{ amount: Math.max(...amts), monthly: 0, time, dateGuess: false, counterparty: name, installment: months >= 2 ? months : 0,
          round: rn ? +rn[1] : 0, institution: inst ? inst.name : '', cancel: /취소/.test(all) }];
      }
    }
    const anchors = [];
    lines.forEach((l, i) => {
      const m = CAP_AMT.exec(l);
      if (!m || CAP_SKIP.test(l)) return;
      if (!m[2] && !/,/.test(m[1])) return;                    // '2026' 같은 숫자는 금액이 아님
      if (!m[2] && /^\d{4,8}$/.test(m[1])) return;
      const v = parseInt(m[1].replace(/,/g, ''), 10);
      if (v >= 100) anchors.push({ i, v });
    });
    const inst = capInst(lines);
    const isDate = l => capDate(l, now) != null;
    // 목록 모양: 날짜가 각 건의 맨 위에 있는지(카드 앱), 금액 아래에 있는지(페이 앱)
    const dateTop = anchors.length > 0 && lines.slice(Math.max(0, anchors[0].i - 3), anchors[0].i).some(isDate);
    return anchors.map((a, k) => {
      const from = k ? anchors[k - 1].i + 1 : 0, to = k + 1 < anchors.length ? anchors[k + 1].i - 1 : lines.length - 1;
      // 앞쪽: 금액 바로 위에서 날짜 줄을 만날 때까지 (목록에서는 날짜가 한 건의 맨 위)
      const before = [];
      for (let j = a.i - 1; j >= Math.max(from, a.i - 4); j--) {
        if (!dateTop && isDate(lines[j]) && k > 0) break;      // 날짜가 아래에 오는 목록이면 위의 날짜는 앞 건 것
        before.push(lines[j]);
        if (dateTop && isDate(lines[j])) { if (j - 1 >= from && capName(lines[j - 1]) && !before.some(capName)) before.push(lines[j - 1]); break; }
      }
      // 뒤쪽: 다음 건의 날짜나 이름이 나오기 전까지 (할부·회차 정보는 보통 금액 아래)
      const after = [];
      for (let j = a.i + 1; j <= Math.min(to, a.i + 3); j++) {
        const l = lines[j];
        if (isDate(l) && !/개월|회차|할부/.test(l)) { if (!dateTop) after.push(l); if (dateTop ? k + 1 < anchors.length : true) break; }
        if (k + 1 < anchors.length && anchors[k + 1].i - j <= 2 && capName(l) && !/개월|회차|할부|일시불/.test(l)) break;
        after.push(l);
      }
      let time = capDate(lines[a.i], now);
      for (const l of before) { if (time) break; time = capDate(l, now); }
      for (const l of after) { if (time) break; time = capDate(l, now); }
      const own = [lines[a.i], ...after].join('\n');
      let months = installmentOf(own), round = 0, m;
      if (!months && !/일시불/.test(own)) months = installmentOf(before.join('\n'));
      const all = [own, ...before].join('\n');
      let statement = false;
      if ((m = /할부\s*\(\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*\)/.exec(all))) { round = +m[1]; months = +m[2]; statement = true; }
      else if ((m = /(\d{1,2})\s*\/\s*(\d{1,2})\s*회/.exec(all))) { round = +m[1]; months = months || +m[2]; }
      else if ((m = /(\d{1,2})\s*회차/.exec(all))) round = +m[1];
      let dateGuess = false;
      if (round && !time) { const d = new Date(now); time = new Date(d.getFullYear(), d.getMonth() - (round - 1), d.getDate(), 12).getTime(); dateGuess = true; }
      let name = capName(lines[a.i]);
      for (const l of before) { if (name) break; name = capName(l); }
      for (const l of after) { if (name) break; name = capName(l); }
      // 명세서 목록의 할부 금액은 이번 달 낼 돈이라 전체 금액은 개월 수를 곱해 어림 (상세 화면의 거래금액이 정확)
      const monthly = statement && months >= 2 ? a.v : 0;
      return { amount: monthly ? a.v * months : a.v, monthly, time, dateGuess, counterparty: name, installment: months >= 2 ? months : 0, round,
        institution: inst ? inst.name : '', cancel: /취소/.test(lines[a.i]) };
    });
  }

  function isTopUp(t, text) {
    if (t.isCancel) return false;
    const all = (t.counterparty || '') + ' ' + (text || '');
    if (t.instType === BANK && t.direction === OUT && TOPUP_TARGET.test(all)) return true;
    if (t.instType === PAY && t.direction === IN && /충전/.test(all)) return true;
    return false;
  }

  function isSelfTransfer(t, myName) {
    const me = (myName || '').trim();
    if (!me || t.isCancel) return false;
    if (t.instType !== BANK && t.instType !== PAY) return false;
    const p = person(t.counterparty);
    return !!p && sameName(p, me);
  }

  function defaultKind(dir, isCancel) {
    if (dir === OUT) return 'EXPENSE';
    return isCancel ? 'EXPENSE' : 'INCOME';
  }

  // ---------- 카테고리 ----------

  const EXPENSE_CATS = ['식비', '카페', '편의점', '마트·쇼핑', '선물', '리드·악기', '교통', '주거·통신', '의료', '문화·여가', '송금', '기타'];
  const INCOME_CATS = ['급여', '레슨비', '용돈·송금', '환급·이자', '기타'];
  // 카드사가 잘라 보내는 이름은 통째로 같을 때만 (예: 카카오 선물하기 → '주식회사 카')
  const EXACT = { '주식회사카': '선물', '(주)카': '선물', '주식회사카카오선물하기': '선물' };
  const RULES = [
    ['선물', ['카카오선물', '카카오 선물', '선물하기', '기프티콘', '기프티쇼']],
    // 이름이 겹치는 곳 먼저 (GS칼텍스·GS샵은 편의점이 아님)
    ['교통', ['GS칼텍스', '지에스칼텍스', 'GS 칼텍스']],
    ['마트·쇼핑', ['GS더프레시', '지에스더프레시', 'GS수퍼', '지에스수퍼', 'GS샵', 'GSSHOP', '지에스샵', '지에스홈쇼핑', 'GS홈쇼핑']],
    ['카페', ['스타벅스', 'STARBUCKS', '커피', '투썸', '이디야', '메가엠지씨', '메가커피', '빽다방', '카페', '폴바셋', '할리스', '컴포즈', '파스쿠찌', '블루보틀', '공차', '베이커리', '파리바게뜨', '뚜레쥬르']],
    ['편의점', ['GS25', 'GS 25', 'GS리테일', '지에스', '씨스페이스', '코리아세븐', '세븐-일레븐', '7-ELEVEN', '7ELEVEN', '이마트이십사', '스토리웨이', 'CU', '씨유', '세븐일레븐', '이마트24', '미니스톱', '편의점']],
    ['식비', ['배달의민족', '배민', '땡겨요', '요기요', '쿠팡이츠', '맥도날드', '버거킹', '롯데리아', 'KFC', '맘스터치', '김밥', '식당', '치킨', '피자', '국밥', '분식', '반점', '식육', '고기', '초밥', '스시', '푸드', '레스토랑', '마라', '떡볶이', '도시락', '서브웨이']],
    ['마트·쇼핑', ['이마트', '홈플러스', '롯데마트', '코스트코', '쿠팡', '컬리', '다이소', '올리브영', '무신사', '11번가', 'G마켓', '지마켓', '옥션', 'SSG', '백화점', '아울렛', '알리', '테무', '마트', '하나로']],
    ['교통', ['택시', '카카오T', '카카오모빌리티', '티머니', '코레일', 'SRT', '주유', '칼텍스', 'SK에너지', 'S-OIL', '에쓰오일', '현대오일', '버스', '지하철', '하이패스', '도로공사', '주차', '쏘카', '타다']],
    ['주거·통신', ['SKT', 'SK텔레콤', 'KT', 'LGU', '유플러스', '관리비', '전기', '가스', '수도', '월세', '인터넷']],
    ['의료', ['병원', '의원', '약국', '치과', '한의원', '내과', '외과', '안과', '피부과']],
    ['리드·악기', ['REED', 'LAVORO', '라보로', 'VANDOREN', '반도렌', '반도린', 'D\'ADDARIO', 'DADDARIO', '다다리오', 'RICO', '리코리드', 'SELMER', '셀마', '셀머', '악기', '관악기', '목관', '색소폰', '클라리넷', '오보에', '바순', '낙원상가']],
    ['문화·여가', ['CGV', '메가박스', '롯데시네마', '넷플릭스', 'NETFLIX', '유튜브', 'YOUTUBE', '멜론', '스포티파이', '티빙', '웨이브', '디즈니', '야놀자', '여기어때', '인터파크', '교보문고', '예스24', '밀리의서재', '케이티밀리', '리디', '윌라', '알라딘', '노래', 'PC방', '헬스', '필라테스']],
  ];

  function guessCategory(cp, kind, institution) {
    if (kind === 'TRANSFER') return '이체';
    const c = cp || '';
    if (kind === 'INCOME') {
      if (['급여', '월급', '상여', '보너스'].some(w => c.includes(w))) return '급여';
      if (['이자', '환급', '캐시백', '환불'].some(w => c.includes(w))) return '환급·이자';
      if (/^[가-힣]{2,4}$/.test(c)) return '용돈·송금';
      return '기타';
    }
    const ex = EXACT[c.replace(/\s+/g, '')];
    if (ex) return ex;
    const lc = c.toLowerCase();
    for (const [cat, keys] of RULES) if (keys.some(k => lc.includes(k.toLowerCase()))) return cat;
    const i = BY_NAME[institution];
    if (i && i.type === PAY && /^[가-힣]{2,4}$/.test(c)) return '송금';
    return '기타';
  }

  const api = {
    IN, OUT, BANK, CARD, PAY, WALLET, UNKNOWN, KIND, EXPENSE_CATS, INCOME_CATS, installmentOf, parseCapture,
    parse, appName, acctTail, cardName, counterparty, findInstitution, isDuplicate, findDuplicate, isTransferPair,
    findTransferPartner, isSelfTransfer, isTopUp, defaultKind, guessCategory, TRANSFER_WINDOW_MS,
  };
  root.GagyebuCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
