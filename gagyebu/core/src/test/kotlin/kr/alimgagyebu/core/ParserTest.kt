package kr.alimgagyebu.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ParserTest {
    private val SMS = "com.samsung.android.messaging"

    @Test fun shinhanCardSmsOneLine() {
        val p = assertNotNull(Parser.parse(SMS, "15447200",
            "[Web발신]\n신한카드(1234)승인 홍*동 12,500원(일시불)12/08 13:24 스타벅스 누적1,234,567원"))
        assertEquals(12500, p.amount)
        assertEquals(Direction.OUT, p.direction)
        assertEquals("신한카드", p.institution)
        assertEquals(InstType.CARD, p.instType)
        assertEquals("스타벅스", p.counterparty)
        assertEquals(1234567, p.balance)
        assertEquals("1234", p.accountHint)
    }

    @Test fun kbCardSmsMultiLine() {
        val p = assertNotNull(Parser.parse(SMS, "KB국민카드",
            "[Web발신]\nKB국민카드1*2*승인\n홍*동님\n8,900원 일시불\n12/08 13:24\nGS25 역삼점\n누적345,000원"))
        assertEquals(8900, p.amount)
        assertEquals(Direction.OUT, p.direction)
        assertEquals("KB국민카드", p.institution)
        assertEquals("GS25 역삼점", p.counterparty)
        assertEquals("1*2*", p.accountHint)
    }

    @Test fun kbBankPushWithoutWon() {
        val p = assertNotNull(Parser.parse("com.kbstar.kbbank", "KB스타뱅킹",
            "[KB]12/08 13:24 123456**789 홍길동 입금 50,000 잔액 1,234,567"))
        assertEquals(50000, p.amount)
        assertEquals(Direction.IN, p.direction)
        assertEquals("KB국민은행", p.institution)
        assertEquals(InstType.BANK, p.instType)
        assertEquals("홍길동", p.counterparty)
        assertEquals(1234567, p.balance)
    }

    @Test fun kakaoBankIncoming() {
        val p = assertNotNull(Parser.parse("com.kakaobank.channel", "입금 30,000원",
            "홍길동 → 내 입출금통장(1234)"))
        assertEquals(30000, p.amount)
        assertEquals(Direction.IN, p.direction)
        assertEquals("카카오뱅크", p.institution)
        assertEquals("홍길동", p.counterparty)
    }

    @Test fun kakaoBankOutgoing() {
        val p = assertNotNull(Parser.parse("com.kakaobank.channel", "출금 12,000원",
            "내 입출금통장(1234) → 김철수"))
        assertEquals(Direction.OUT, p.direction)
        assertEquals("김철수", p.counterparty)
    }

    @Test fun kakaoPaySend() {
        val p = assertNotNull(Parser.parse("com.kakao.talk", "카카오페이",
            "홍길동님에게 10,000원을 송금했어요."))
        assertEquals(10000, p.amount)
        assertEquals(Direction.OUT, p.direction)
        assertEquals("카카오페이", p.institution)
        assertEquals(InstType.PAY, p.instType)
        assertEquals("홍길동", p.counterparty)
    }

    @Test fun kakaoPayReceive() {
        val p = assertNotNull(Parser.parse("com.kakao.talk", "카카오페이",
            "김철수님이 20,000원을 보냈어요."))
        assertEquals(Direction.IN, p.direction)
        assertEquals("김철수", p.counterparty)
    }

    @Test fun kakaoPayCharge() {
        val p = assertNotNull(Parser.parse("com.kakaopay.app", "카카오페이머니",
            "50,000원 충전 완료"))
        assertEquals(Direction.IN, p.direction)
        assertEquals(50000, p.amount)
    }

    @Test fun tossSend() {
        val p = assertNotNull(Parser.parse("viva.republica.toss", "토스",
            "김영희님에게 15,000원을 보냈어요"))
        assertEquals(Direction.OUT, p.direction)
        assertEquals("김영희", p.counterparty)
    }

    @Test fun cardCancelIsRefund() {
        val p = assertNotNull(Parser.parse(SMS, "삼성카드",
            "[Web발신]\n삼성카드 승인취소 홍*동 12,500원 12/08 14:00 스타벅스"))
        assertEquals(Direction.IN, p.direction)
        assertTrue(p.isCancel)
        assertEquals(Kind.EXPENSE, defaultKind(p.direction, p.isCancel))
    }

    @Test fun checkCardPurchaseFromBankApp() {
        val p = assertNotNull(Parser.parse("com.kakaobank.channel", "카카오뱅크",
            "체크카드 승인 4,500원 메가커피"))
        assertEquals(Direction.OUT, p.direction)
        assertEquals(InstType.CARD, p.instType)
    }

    @Test fun ignoresFriendChatOnKakaotalk() {
        assertNull(Parser.parse("com.kakao.talk", "엄마", "50,000원 입금했어"))
    }

    @Test fun ignoresPersonalSms() {
        assertNull(Parser.parse(SMS, "010-1234-5678", "아까 3,000원 보냈어"))
    }

    @Test fun ignoresScheduledAndAds() {
        assertNull(Parser.parse("com.shinhan.sbanking", "신한은행", "12/10 자동이체 출금 예정 금액 55,000원"))
        assertNull(Parser.parse("kr.co.samsungcard.mpocket", "삼성카드", "(광고) 최대 30,000원 캐시백"))
        assertNull(Parser.parse("com.kbstar.kbbank", "KB", "로그인 되었습니다"))
    }

    @Test fun inOutWordInsideAccountName() {
        val p = assertNotNull(Parser.parse("com.shinhan.sbanking", "신한은행",
            "입출금통장 출금 7,000원 김밥천국"))
        assertEquals(Direction.OUT, p.direction)
    }

    @Test fun samsungPayIsWallet() {
        val p = assertNotNull(Parser.parse("com.samsung.android.spay", "결제 완료",
            "신한카드 12,500원"))
        assertEquals(InstType.WALLET, p.instType)
        assertEquals(Direction.OUT, p.direction)
    }

    @Test fun shinhanBankSms() {
        val p = assertNotNull(Parser.parse(SMS, "15778000",
            "[Web발신]\n신한12/08 13:24\n110-***-123456\n출금 12,500\n잔액 1,234,567\n 홍길동"))
        assertEquals(12500, p.amount)
        assertEquals(Direction.OUT, p.direction)
        assertEquals("신한은행", p.institution)
        assertEquals(InstType.BANK, p.instType)
        assertEquals("홍길동", p.counterparty)
        assertEquals(1234567, p.balance)
    }

    @Test fun shinhanBankSmsIncoming() {
        val p = assertNotNull(Parser.parse(SMS, "15778000",
            "[Web발신]\n신한12/08 13:30\n110-***-123456\n입금 50,000\n잔액 1,284,567\n 카카오페이"))
        assertEquals(Direction.IN, p.direction)
        assertEquals("신한은행", p.institution)
    }

    @Test fun shinhanCheckCardStillCard() {
        val p = assertNotNull(Parser.parse(SMS, "15447200",
            "[Web발신]\n신한체크승인 홍*동 4,500원 12/08 13:24 메가커피"))
        assertEquals("신한카드", p.institution)
        assertEquals(InstType.CARD, p.instType)
    }

    @Test fun gsCategories() {
        for (cp in listOf("GS25 역삼점", "지에스25역삼", "지에스(GS25)강남", "GS 25 선릉"))
            assertEquals("편의점", Categories.guess(cp, Kind.EXPENSE), cp)
        assertEquals("교통", Categories.guess("GS칼텍스 역삼주유소", Kind.EXPENSE))
        assertEquals("마트·쇼핑", Categories.guess("GS더프레시 역삼", Kind.EXPENSE))
    }

    @Test fun realShinhanGs25() {
        val p = assertNotNull(Parser.parse(SMS, "15447200",
            "[Web발신]\n신한카드(0099)승인 박*준 15,100원(일시불)12/08 21:34 지에스(GS)25 누적4,485,352원"))
        assertEquals(15100, p.amount)
        assertEquals("GS25", p.counterparty)
    }

    @Test fun overseasApproveAndCancel() {
        val a = assertNotNull(Parser.parse(SMS, "15447200",
            "[Web발신]\n신한(0099)해외승인 박*준 CAD 50.00 (CA)10/13 04:23 BIKE SHARE 누적6,375,883원"))
        assertEquals("신한카드", a.institution)
        assertEquals(InstType.CARD, a.instType)
        assertEquals(Direction.OUT, a.direction)
        assertEquals("CAD", a.foreignCur)
        assertEquals(50.0, a.foreignValue)
        assertEquals("BIKE SHARE", a.counterparty)
        val c = assertNotNull(Parser.parse(SMS, "15447200",
            "[Web발신]\n신한해외취소 박*준(0099) 10/15 04:48 CAD 50.00 (CA)BIKE SHARE 누적6,427,997원"))
        assertEquals("신한카드", c.institution)
        assertTrue(c.isCancel)
        val e = assertNotNull(Parser.parse(SMS, "15447200",
            "[Web발신]\n신한(0099)해외승인 박*준 241.53 유로 (TR)11/09 14:44 LAVOROREED 누적5,337,011원"))
        assertEquals("EUR", e.foreignCur)
        assertEquals("LAVOROREED", e.counterparty)
    }

    @Test fun giftCategory() {
        assertEquals("선물", Categories.guess("주식회사 카", Kind.EXPENSE))
        assertEquals("선물", Categories.guess("카카오선물하기", Kind.EXPENSE))
        assertEquals("카페", Categories.guess("주식회사 카페베네", Kind.EXPENSE))
    }
}
