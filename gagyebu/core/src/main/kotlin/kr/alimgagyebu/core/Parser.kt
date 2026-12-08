package kr.alimgagyebu.core

/**
 * 은행·카드·간편결제 알림 글에서 금액, 들어옴/나감, 기관, 상대방(가맹점)을 뽑는다.
 * 기관마다 문구가 달라서, 정해진 양식 대신 공통 단서(…원, 입금/출금/승인, 잔액/누적)를 쓴다.
 */
object Parser {

    /** 이런 말이 있으면 실제 거래가 아니다 (예정·청구·광고·실패 등). */
    private val NOT_A_TRANSACTION = listOf(
        "예정", "청구", "명세서", "광고", "한도", "거절", "실패", "잔액부족", "잔액 부족",
        "인증번호", "미납", "결제일", "납부일", "이벤트", "당첨",
    )

    private const val NUM = """\d{1,3}(?:,\d{3})+|\d+"""

    private val BALANCE = Regex("""(잔액|잔고|누적|누계|사용가능|이용가능)\s*(?:금액)?\s*[:：]?\s*(-?(?:$NUM))\s*원?""")
    private val DATE_TIME = listOf(
        Regex("""\d{2,4}[./-]\d{1,2}[./-]\d{1,2}"""),
        Regex("""\d{1,2}월\s*\d{1,2}일"""),
        Regex("""\d{1,2}/\d{1,2}"""),
        Regex("""\d{1,2}:\d{2}(?::\d{2})?"""),
    )
    private val HINT_PAREN = Regex("""\((\d{3,4})\)""")
    private val HINT_MASK = Regex("""(?<![\d*])(\d\*\d\*)(?![\d*])""")
    private val HINT_TAIL = Regex("""끝자리\s*(\d{3,4})""")
    private val ACCOUNT_NO = Regex("""[\d*]*\*[\d*]+|\d{2,}-[\d*]{2,}(?:-[\d*]+)*""")
    private val AMOUNT_WON = Regex("""($NUM)\s*원""")
    private val AMOUNT_KRW = Regex("""KRW\s*($NUM)""")
    private val AMOUNT_AFTER_WORD = Regex("""(?:입금|출금|이체|승인|결제|송금|금액)\s*[:：]?\s*(\d{1,3}(?:,\d{3})+|\d{3,})""")

    private val SENT_TO_ME = Regex("""님(?:이|께서)[^\n]{0,25}?(보냈|송금|이체)""")
    private val IN_WORDS = Regex("""받았|받기\s*완료|들어왔|환불|충전|캐시백|이자\s*지급""")
    private val OUT_WORDS = Regex("""승인|결제|보냈|송금|이체|사용|납부|구매|인출|출금""")
    private val CARD_WORDS = Regex("""승인|일시불|할부|체크카드|신용카드|해외취소""")

    // 은행 이름으로 온 카드 결제(예: "신한(0099)해외승인")는 같은 금융그룹 카드로 본다
    private val CARD_OF = mapOf("신한은행" to "신한카드", "KB국민은행" to "KB국민카드", "우리은행" to "우리카드",
        "하나은행" to "하나카드", "NH농협은행" to "NH농협카드", "IBK기업은행" to "IBK기업카드", "씨티은행" to "씨티카드")

    // 해외 결제: "CAD 50.00", "241.53 유로" → 원화는 대략 환율로 어림
    private const val FNUM = """\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?"""
    private val RATE = mapOf("USD" to 1400.0, "CAD" to 1000.0, "EUR" to 1600.0, "JPY" to 9.3, "CNY" to 195.0,
        "GBP" to 1850.0, "AUD" to 920.0, "NZD" to 830.0, "HKD" to 180.0, "SGD" to 1080.0, "THB" to 42.0,
        "PHP" to 24.0, "TWD" to 44.0, "CHF" to 1750.0, "MXN" to 75.0, "TRY" to 35.0, "VND" to 0.055,
        "IDR" to 0.088, "MYR" to 330.0, "AED" to 380.0)
    private val CUR_WORD = mapOf("달러" to "USD", "유로" to "EUR", "엔" to "JPY", "위안" to "CNY", "파운드" to "GBP", "바트" to "THB")
    private val FOREIGN_CODE = Regex("""(?:^|[^A-Za-z])(${RATE.keys.joinToString("|")})\s*($FNUM)""")
    private val FOREIGN_WORD = Regex("""($FNUM)\s*(${CUR_WORD.keys.joinToString("|")})(?![가-힣])""")
    private val COUNTRY = Regex("""\([A-Z]{2}\)""")
    private val BRAND_PAREN = Regex("""([가-힣]+)\(([A-Za-z]+)\)(\d+)""")

    private data class Fx(val cur: String, val value: Double, val match: String)
    private fun findForeign(s: String): Fx? {
        FOREIGN_CODE.find(s)?.let { return Fx(it.groupValues[1], it.groupValues[2].replace(",", "").toDouble(), it.value) }
        FOREIGN_WORD.find(s)?.let { return Fx(CUR_WORD.getValue(it.groupValues[2]), it.groupValues[1].replace(",", "").toDouble(), it.value) }
        return null
    }

    private val PERSON = Regex("""([가-힣A-Za-z0-9]{2,20}?)\s*님\s*(?:에게|께|한테|이|께서|으로부터|으로|의)""")

    private val STOP_WORDS = setOf(
        "승인", "취소", "승인취소", "일시불", "할부", "개월", "입금", "출금", "이체", "송금", "결제",
        "완료", "잔액", "누적", "체크", "신용", "사용", "금액", "원", "님", "알림", "거래", "내역",
        "통장", "계좌", "해외", "국내", "KRW", "정상", "내", "나의", "에게", "으로", "로",
        "보냈어요", "받았어요", "했어요", "했습니다", "되었습니다", "됐어요", "입니다", "있어요",
        "입금되었습니다", "출금되었습니다", "승인되었습니다", "결제되었습니다", "자동이체",
        "보낸", "받은", "분", "사람", "충전", "환불", "카드", "Web발신", "web발신",
    )

    /** 이 앱에서 온 이 알림을 금융 알림 후보로 볼지. */
    fun isFinanceSource(pkg: String, title: String, text: String): Boolean {
        if (pkg in Institutions.chatPackages) return false
        if (pkg in Institutions.packages) return true
        if (pkg in Institutions.messagingPackages) {
            return text.contains("Web발신", ignoreCase = true) ||
                Institutions.find(title) != null || Institutions.find(text) != null
        }
        if (pkg == Institutions.KAKAOTALK) {
            // 친구 채팅은 빼고, 카카오페이·은행 채널 메시지만
            return Institutions.find(title) != null
        }
        return Institutions.find(title) != null
    }

    fun parse(pkg: String, title: String, text: String): ParsedTx? {
        if (!isFinanceSource(pkg, title, text)) return null
        val full = (title + "\n" + text).replace("[Web발신]", " ").replace("(Web발신)", " ")
        if (NOT_A_TRANSACTION.any { full.contains(it) }) return null

        // 1) 잔액·누적은 따로 뽑고 지운다 (금액으로 착각하지 않게)
        val balance = BALANCE.find(full)?.groupValues?.get(2)?.toMoney()
        var work = BALANCE.replace(full, " ")

        // 2) 카드/계좌 끝자리
        val hint = HINT_PAREN.find(work)?.groupValues?.get(1)
            ?: HINT_TAIL.find(work)?.groupValues?.get(1)
            ?: HINT_MASK.find(work)?.groupValues?.get(1)

        val fx = findForeign(work)
        if (fx != null) work = work.replace(fx.match, " ")

        // 3) 날짜·시간·계좌번호 지우기
        for (r in DATE_TIME) work = r.replace(work, " ")
        work = HINT_PAREN.replace(work, " ")
        work = ACCOUNT_NO.replace(work, " ")

        // 4) 금액
        var amount = (AMOUNT_WON.find(work) ?: AMOUNT_KRW.find(work) ?: AMOUNT_AFTER_WORD.find(work))
            ?.groupValues?.get(1)?.toMoney()
        var foreign: Fx? = null
        if ((amount == null || amount <= 0) && fx != null && fx.value > 0) {
            amount = maxOf(1L, Math.round(fx.value * RATE.getValue(fx.cur)))
            foreign = fx
        }
        if (amount == null || amount <= 0) return null

        // 5) 기관
        val inst = institutionFor(pkg, title, text)

        // 6) 들어옴/나감
        val d = direction(full, inst) ?: return null

        val isCardTx = inst?.type == InstType.CARD || CARD_WORDS.containsMatchIn(full)
        val bankCard = inst?.type == InstType.BANK && isCardTx && (d.first == Direction.OUT || d.second)
        val type = when {
            inst == null -> if (isCardTx) InstType.CARD else InstType.UNKNOWN
            bankCard -> InstType.CARD
            else -> inst.type
        }
        val name = inst?.let { if (bankCard) CARD_OF[it.name] ?: it.name else it.name } ?: "기타"

        return ParsedTx(
            amount = amount,
            direction = d.first,
            institution = name,
            instType = type,
            counterparty = counterparty(text),
            balance = balance,
            accountHint = hint,
            isCancel = d.second,
            foreignCur = foreign?.cur,
            foreignValue = foreign?.value,
        )
    }

    private fun institutionFor(pkg: String, title: String, text: String): Institution? {
        val fromPkg = Institutions.packages[pkg]?.let { Institutions.byName(it) }
        // 삼성페이 같은 지갑 앱은 그냥 지갑으로 둔다 (같은 결제의 카드 알림과 합쳐진다)
        if (fromPkg != null) return fromPkg
        val found = Institutions.find(title) ?: Institutions.find(text)
        if (found != null) return found
        if (pkg == Institutions.KAKAOTALK) return Institutions.byName("카카오페이")
        return null
    }

    /** (방향, 취소여부) */
    private fun direction(full: String, inst: Institution?): Pair<Direction, Boolean>? {
        val t = full.replace("입출금", "")
        if (t.contains("취소")) return Direction.IN to true

        // 카드 승인은 '충전' 같은 말이 있어도 나가는 돈
        if (inst?.type == InstType.CARD || CARD_WORDS.containsMatchIn(t)) return Direction.OUT to false

        val iIn = t.indexOf("입금")
        val iOut = t.indexOf("출금")
        if (iIn >= 0 || iOut >= 0) {
            return if (iOut < 0 || (iIn in 0 until iOut)) Direction.IN to false else Direction.OUT to false
        }
        if (SENT_TO_ME.containsMatchIn(t)) return Direction.IN to false
        if (IN_WORDS.containsMatchIn(t)) return Direction.IN to false
        if (OUT_WORDS.containsMatchIn(t)) return Direction.OUT to false
        return null
    }

    /** 가맹점 또는 보낸/받는 사람. 못 찾으면 null. */
    fun counterparty(text: String): String? {
        val body = text.replace("[Web발신]", " ").replace("(Web발신)", " ")
        PERSON.find(body)?.groupValues?.get(1)?.let { name ->
            if (!Institutions.isInstitutionName(name) && name !in STOP_WORDS) return name
        }

        var work = BALANCE.replace(body, " ")
        findForeign(work)?.let { work = work.replace(it.match, " ") }
        work = COUNTRY.replace(BRAND_PAREN.replace(work, "$2$3"), " ")
        for (r in DATE_TIME) work = r.replace(work, " ")
        work = HINT_PAREN.replace(work, " ")
        work = ACCOUNT_NO.replace(work, " ")
        work = AMOUNT_WON.replace(work, " ")
        work = AMOUNT_KRW.replace(work, " ")
        work = Regex("""\[[^\]]*]""").replace(work, " ")
        // 기관 이름 지우기 (긴 이름부터)
        Institutions.all.flatMap { it.aliases }.sortedByDescending { it.length }.forEach {
            work = work.replace(it, " ", ignoreCase = true)
        }
        for (w in listOf("해외승인", "해외취소", "승인취소", "승인", "일시불", "입출금", "입금", "출금", "체크", "님")) {
            work = work.replace(w, " ")
        }

        val lines = work.lines().map { line ->
            line.split(Regex("""[\s()<>:：,/·|→←\-~"'.]+"""))
                .map { it.trim() }
                .filter { tok ->
                    tok.length >= 2 &&
                        tok !in STOP_WORDS &&
                        !tok.contains('*') &&
                        !tok.all { it.isDigit() || it == ',' } &&
                        !Regex("""\d+개월|\d+원""").matches(tok) &&
                        !tok.endsWith("했어요") && !tok.endsWith("습니다") && !tok.endsWith("어요")
                }
        }.filter { it.isNotEmpty() }

        val pick = lines.lastOrNull() ?: return null
        return pick.take(3).joinToString(" ").take(30).ifBlank { null }
    }

    private fun String.toMoney(): Long? = replace(",", "").toLongOrNull()
}
