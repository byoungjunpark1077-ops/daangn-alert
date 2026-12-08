package kr.alimgagyebu.core

import kotlin.math.abs

/**
 * 새로 들어온 거래가
 *  - 이미 받은 알림과 같은 거래인지 (중복: 카드 문자 + 카드 앱 푸시, 체크카드 승인 + 은행 출금 …)
 *  - 내 다른 계좌로 옮긴 돈의 반쪽인지 (이체: 카카오페이 -1만 / 은행 +1만)
 * 를 판단한다.
 */
object Reconciler {
    const val DUP_WINDOW_MS = 5 * 60_000L
    const val TRANSFER_WINDOW_MS = 10 * 60_000L

    fun isDuplicate(a: Tx, b: Tx): Boolean {
        if (a.manual || b.manual) return false
        if (a.amount != b.amount || a.direction != b.direction) return false
        if (abs(a.time - b.time) > DUP_WINDOW_MS) return false

        if (a.institution == b.institution) {
            // 같은 곳이라도 잔액/누적이 다르면 서로 다른 거래 (같은 금액 두 번 결제)
            if (a.balance != null && b.balance != null && a.balance != b.balance) return false
            if (a.accountHint != null && b.accountHint != null && a.accountHint != b.accountHint) return false
            return true
        }

        val types = setOf(a.instType, b.instType)
        return when {
            // 삼성페이·쇼핑앱 결제 알림은 카드/은행 알림과 같은 돈
            InstType.WALLET in types || InstType.UNKNOWN in types -> true
            // 체크카드 승인 + 연결 통장 출금
            types == setOf(InstType.CARD, InstType.BANK) -> true
            // 네이버페이·카카오페이로 카드 결제
            types == setOf(InstType.PAY, InstType.CARD) -> true
            // 페이 결제/송금 시 연결 통장에서 바로 빠져나간 경우
            types == setOf(InstType.PAY, InstType.BANK) -> a.direction == Direction.OUT
            else -> false
        }
    }

    fun findDuplicate(new: Tx, existing: List<Tx>): Tx? =
        existing.asSequence()
            // 이체로 짝지어진 거래는 '돈을 옮긴 것'이라 결제 알림과 합치지 않는다
            .filter { it.id != new.id && it.dupOf == null && it.pairId == null }
            .filter { isDuplicate(new, it) }
            .minByOrNull { abs(it.time - new.time) }

    fun isTransferPair(a: Tx, b: Tx, myName: String?): Boolean {
        if (a.manual || b.manual) return false
        if (a.amount != b.amount || a.direction == b.direction) return false
        if (abs(a.time - b.time) > TRANSFER_WINDOW_MS) return false
        if (a.dupOf != null || b.dupOf != null || a.pairId != null || b.pairId != null) return false
        if (a.isCancel || b.isCancel) return false
        val okTypes = setOf(InstType.BANK, InstType.PAY)
        if (a.instType !in okTypes || b.instType !in okTypes) return false
        if (a.institution == b.institution &&
            (a.accountHint == null || b.accountHint == null || a.accountHint == b.accountHint)
        ) return false

        // 상대방 이름으로 걸러내기: 내 계좌끼리면 보낸 쪽 받는 사람 = 받은 쪽 보낸 사람 = 나
        val pa = person(a.counterparty)
        val pb = person(b.counterparty)
        if (pa != null && pb != null && !sameName(pa, pb)) return false
        val me = myName?.trim()?.takeIf { it.isNotEmpty() }
        if (me != null) {
            if (pa != null && !sameName(pa, me)) return false
            if (pb != null && !sameName(pb, me)) return false
        }
        return true
    }

    fun findTransferPartner(new: Tx, existing: List<Tx>, myName: String?): Tx? =
        existing.asSequence()
            .filter { it.id != new.id }
            .filter { isTransferPair(new, it, myName) }
            .minByOrNull { abs(it.time - new.time) }

    /** 짝이 없어도, 보낸/받는 사람이 나면 내 계좌끼리 옮긴 돈 (예: 카카오페이 → 내 은행) */
    fun isSelfTransfer(t: Tx, myName: String?): Boolean {
        val me = myName?.trim()?.takeIf { it.isNotEmpty() } ?: return false
        if (t.isCancel || (t.instType != InstType.BANK && t.instType != InstType.PAY)) return false
        val p = person(t.counterparty) ?: return false
        return sameName(p, me)
    }

    /** 상대방이 사람 이름처럼 보이면 돌려준다 (가맹점·기관이면 null). */
    private fun person(cp: String?): String? {
        val c = cp?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (Institutions.isInstitutionName(c) || Institutions.find(c) != null) return null
        if (!Regex("""[가-힣]{2,5}""").matches(c)) return null
        return c
    }

    private fun sameName(a: String, b: String) = a.contains(b) || b.contains(a)
}
