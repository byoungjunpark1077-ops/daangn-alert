package kr.alimgagyebu.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ReconcilerTest {
    private val t0 = 1_765_000_000_000L
    private fun min(m: Int) = t0 + m * 60_000L

    private fun tx(
        id: Long, inst: String, type: InstType, dir: Direction, amount: Long = 10_000,
        time: Long = t0, cp: String? = null, balance: Long? = null,
    ) = Tx(id = id, time = time, amount = amount, direction = dir, institution = inst,
        instType = type, counterparty = cp, balance = balance)

    @Test fun kakaoPayToBankIsTransfer() {
        val kakao = tx(1, "카카오페이", InstType.PAY, Direction.OUT, cp = "홍길동")
        val bank = tx(2, "KB국민은행", InstType.BANK, Direction.IN, time = min(1), cp = "홍길동")
        assertEquals(kakao, Reconciler.findTransferPartner(bank, listOf(kakao), null))
        assertNull(Reconciler.findDuplicate(bank, listOf(kakao)))
    }

    @Test fun transferNotPairedWhenNamesDiffer() {
        val kakao = tx(1, "카카오페이", InstType.PAY, Direction.OUT, cp = "김철수")
        val bank = tx(2, "KB국민은행", InstType.BANK, Direction.IN, time = min(1), cp = "이영희")
        assertFalse(Reconciler.isTransferPair(kakao, bank, null))
    }

    @Test fun transferRespectsMyName() {
        val kakao = tx(1, "카카오페이", InstType.PAY, Direction.OUT, cp = "김철수")
        val bank = tx(2, "KB국민은행", InstType.BANK, Direction.IN, time = min(1))
        assertFalse(Reconciler.isTransferPair(kakao, bank, "홍길동"))
        assertTrue(Reconciler.isTransferPair(kakao.copy(counterparty = "홍길동"), bank, "홍길동"))
    }

    @Test fun transferTooFarApart() {
        val a = tx(1, "카카오페이", InstType.PAY, Direction.OUT)
        val b = tx(2, "KB국민은행", InstType.BANK, Direction.IN, time = min(30))
        assertFalse(Reconciler.isTransferPair(a, b, null))
    }

    @Test fun cardPurchaseIsNeverTransfer() {
        val card = tx(1, "신한카드", InstType.CARD, Direction.OUT)
        val bank = tx(2, "KB국민은행", InstType.BANK, Direction.IN, time = min(1))
        assertFalse(Reconciler.isTransferPair(card, bank, null))
    }

    @Test fun smsAndPushFromSameCardAreDuplicates() {
        val sms = tx(1, "신한카드", InstType.CARD, Direction.OUT, amount = 12_500, balance = 1_234_567)
        val push = tx(2, "신한카드", InstType.CARD, Direction.OUT, amount = 12_500, time = min(0) + 3_000)
        assertEquals(sms, Reconciler.findDuplicate(push, listOf(sms)))
    }

    @Test fun sameAmountTwiceWithDifferentBalanceIsNotDuplicate() {
        val a = tx(1, "신한카드", InstType.CARD, Direction.OUT, amount = 4_500, balance = 100_000)
        val b = tx(2, "신한카드", InstType.CARD, Direction.OUT, amount = 4_500, time = min(1), balance = 104_500)
        assertNull(Reconciler.findDuplicate(b, listOf(a)))
    }

    @Test fun checkCardAndBankWithdrawalAreDuplicates() {
        val card = tx(1, "신한카드", InstType.CARD, Direction.OUT, amount = 7_000, cp = "김밥천국")
        val bank = tx(2, "신한은행", InstType.BANK, Direction.OUT, amount = 7_000, time = min(1))
        assertEquals(card, Reconciler.findDuplicate(bank, listOf(card)))
    }

    @Test fun samsungPayAndCardAreDuplicates() {
        val wallet = tx(1, "삼성페이", InstType.WALLET, Direction.OUT, amount = 12_500)
        val card = tx(2, "신한카드", InstType.CARD, Direction.OUT, amount = 12_500, time = min(0) + 2_000)
        assertEquals(wallet, Reconciler.findDuplicate(card, listOf(wallet)))
    }

    @Test fun twoDifferentBanksSameAmountAreNotDuplicates() {
        val a = tx(1, "KB국민은행", InstType.BANK, Direction.OUT)
        val b = tx(2, "신한은행", InstType.BANK, Direction.OUT, time = min(1))
        assertNull(Reconciler.findDuplicate(b, listOf(a)))
    }

    @Test fun bankToKakaoPayChargeThenSendToFriend() {
        // 통장 -1만(충전) / 카카오페이 +1만(충전) → 이체, 카카오페이 -1만(친구 송금) → 지출
        val bankOut = tx(1, "KB국민은행", InstType.BANK, Direction.OUT, cp = null)
        val payIn = tx(2, "카카오페이", InstType.PAY, Direction.IN, time = min(0) + 1_000)
        val paySend = tx(3, "카카오페이", InstType.PAY, Direction.OUT, time = min(0) + 2_000, cp = "김철수")

        assertNull(Reconciler.findDuplicate(payIn, listOf(bankOut)))
        assertEquals(bankOut, Reconciler.findTransferPartner(payIn, listOf(bankOut), null))

        val paired = listOf(bankOut.copy(pairId = 2), payIn.copy(pairId = 1))
        // 친구 송금은 이미 이체로 짝지어진 통장 출금과 합쳐지면 안 됨 → 같은 카카오페이 IN과도 반대방향
        assertNull(Reconciler.findTransferPartner(paySend, paired, null))
        assertNull(Reconciler.findDuplicate(paySend, paired))
    }

    @Test fun selfTransferByMyName() {
        val bank = tx(2, "KB국민은행", InstType.BANK, Direction.IN, cp = "홍길동")
        assertTrue(Reconciler.isSelfTransfer(bank, "홍길동"))
        assertFalse(Reconciler.isSelfTransfer(bank.copy(counterparty = "김철수"), "홍길동"))
        assertFalse(Reconciler.isSelfTransfer(bank, null))
    }
}
