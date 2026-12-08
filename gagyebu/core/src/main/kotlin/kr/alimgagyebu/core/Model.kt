package kr.alimgagyebu.core

/** 돈이 들어왔는지(IN) 나갔는지(OUT). */
enum class Direction { IN, OUT }

/** 가계부 합계에서의 구분. 이체는 합계에서 빠진다. */
enum class Kind(val label: String) {
    EXPENSE("지출"),
    INCOME("수입"),
    TRANSFER("이체"),
}

/** 알림을 보낸 곳의 종류. 중복·이체 판단에 쓴다. */
enum class InstType {
    BANK,    // 은행 계좌
    CARD,    // 카드 승인
    PAY,     // 카카오페이·토스 같은 간편결제/송금 (자체 잔액이 있음)
    WALLET,  // 삼성페이처럼 카드 결제를 한 번 더 알려주는 곳
    UNKNOWN,
}

/** 알림 한 개를 분석한 결과. */
data class ParsedTx(
    val amount: Long,
    val direction: Direction,
    val institution: String,
    val instType: InstType,
    val counterparty: String?,
    val balance: Long?,
    val accountHint: String?,
    val isCancel: Boolean,
    /** 해외 결제면 통화와 외화 금액 (amount 는 대략 환율로 어림한 원화) */
    val foreignCur: String? = null,
    val foreignValue: Double? = null,
)

/** 중복·이체 판단에 필요한 거래 정보. */
data class Tx(
    val id: Long = 0,
    val time: Long,
    val amount: Long,
    val direction: Direction,
    val institution: String,
    val instType: InstType,
    val counterparty: String? = null,
    val balance: Long? = null,
    val accountHint: String? = null,
    val isCancel: Boolean = false,
    val dupOf: Long? = null,
    val pairId: Long? = null,
    val manual: Boolean = false,
)

fun defaultKind(direction: Direction, isCancel: Boolean): Kind = when {
    direction == Direction.OUT -> Kind.EXPENSE
    isCancel -> Kind.EXPENSE // 결제 취소·환불은 지출에서 빼는 것으로 처리
    else -> Kind.INCOME
}
