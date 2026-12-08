package kr.alimgagyebu.core

data class Institution(val name: String, val type: InstType, val aliases: List<String>)

object Institutions {
    private fun i(name: String, type: InstType, vararg aliases: String) =
        Institution(name, type, listOf(name) + aliases)

    val all: List<Institution> = listOf(
        // 카드
        i("KB국민카드", InstType.CARD, "국민카드", "KB카드", "KB국민체크", "국민체크"),
        i("신한카드", InstType.CARD, "신한체크", "SOL페이", "신한해외"),
        i("삼성카드", InstType.CARD),
        i("현대카드", InstType.CARD),
        i("롯데카드", InstType.CARD),
        i("우리카드", InstType.CARD, "우리체크"),
        i("하나카드", InstType.CARD, "하나체크"),
        i("BC카드", InstType.CARD, "비씨카드", "BC 카드"),
        i("NH농협카드", InstType.CARD, "농협카드", "NH카드", "NH체크", "농협체크"),
        i("IBK기업카드", InstType.CARD, "기업카드", "IBK카드"),
        i("씨티카드", InstType.CARD),
        // 은행
        i("카카오뱅크", InstType.BANK, "카뱅", "kakaobank"),
        i("토스뱅크", InstType.BANK),
        i("케이뱅크", InstType.BANK, "K뱅크"),
        i("KB국민은행", InstType.BANK, "국민은행", "KB스타뱅킹", "[KB]", "KB국민"),
        i("신한은행", InstType.BANK, "신한SOL", "슈퍼SOL", "SOL뱅크", "[신한]", "신한"),
        i("우리은행", InstType.BANK, "우리WON", "[우리]"),
        i("하나은행", InstType.BANK, "[하나]", "하나"),
        i("NH농협은행", InstType.BANK, "농협은행", "NH농협", "농협", "[NH]"),
        i("IBK기업은행", InstType.BANK, "기업은행", "IBK"),
        i("SC제일은행", InstType.BANK, "SC제일", "제일은행"),
        i("새마을금고", InstType.BANK, "MG새마을금고"),
        i("우체국", InstType.BANK),
        i("신협", InstType.BANK),
        i("수협", InstType.BANK),
        i("부산은행", InstType.BANK, "BNK부산"),
        i("경남은행", InstType.BANK, "BNK경남"),
        i("iM뱅크", InstType.BANK, "대구은행", "DGB"),
        i("광주은행", InstType.BANK),
        i("전북은행", InstType.BANK),
        i("제주은행", InstType.BANK),
        i("씨티은행", InstType.BANK),
        // 간편결제·송금
        i("카카오페이", InstType.PAY, "카카오페이머니", "kakaopay"),
        i("토스", InstType.PAY, "toss"),
        i("네이버페이", InstType.PAY, "N페이", "Npay"),
        i("페이코", InstType.PAY, "PAYCO"),
        i("온누리상품권", InstType.PAY, "온누리", "디지털온누리"),
        i("삼성페이", InstType.WALLET, "Samsung Pay", "삼성월렛", "삼성 월렛"),
    )

    private val byName = all.associateBy { it.name }

    /** 알림을 보낸 앱 → 기관. 은행·카드 앱은 알림 내용보다 이게 더 정확하다. */
    val packages: Map<String, String> = mapOf(
        "com.kbstar.kbbank" to "KB국민은행",
        "com.kbstar.reboot" to "KB국민은행",
        "com.kbcard.cxh.appcard" to "KB국민카드",
        "com.kbcard.kbkookmincard" to "KB국민카드",
        "com.shinhan.sbanking" to "신한은행",
        "com.shcard.smartpay" to "신한카드",
        "com.shinhancard.smartshinhan" to "신한카드",
        "com.wooribank.smart.npib" to "우리은행",
        "com.wooricard.smartapp" to "우리카드",
        "com.kebhana.hanapush" to "하나은행",
        "com.hanabank.ebk.channel.android.hananbank" to "하나은행",
        "com.hanaskcard.paycla" to "하나카드",
        "com.hanaskcard.rocomo.potal" to "하나카드",
        "nh.smart.banking" to "NH농협은행",
        "nh.smart.nhallonepay" to "NH농협카드",
        "com.nh.cashcardapp" to "NH농협카드",
        "com.ibk.android.ionebank" to "IBK기업은행",
        "com.kakaobank.channel" to "카카오뱅크",
        "com.kbankwith.smartbank" to "케이뱅크",
        "viva.republica.toss" to "토스",
        "com.kakaopay.app" to "카카오페이",
        "com.naverfin.payapp" to "네이버페이",
        "com.nhnent.payapp" to "페이코",
        "kr.co.samsungcard.mpocket" to "삼성카드",
        "com.hyundaicard.appcard" to "현대카드",
        "com.lcacApp" to "롯데카드",
        "com.lottemembers.android" to "롯데카드",
        "kvp.jjy.MispAndroid320" to "BC카드",
        "com.bccard.mobilecard" to "BC카드",
        "com.citibank.cardapp" to "씨티카드",
        "com.epost.psf.sdsi" to "우체국",
        "com.smg.spbs" to "새마을금고",
        "com.scbank.ma30" to "SC제일은행",
        "kr.co.busanbank.mbp" to "부산은행",
        "kr.co.dgb.dgbm" to "iM뱅크",
        "com.knb.psb" to "경남은행",
        "com.kjbank.asb.pbanking" to "광주은행",
        "com.samsung.android.spay" to "삼성페이",
        "com.samsung.android.samsungpay.gear" to "삼성페이",
    )

    /** 문자 앱: 은행/카드 문자도 여기서 알림으로 뜬다. */
    val messagingPackages = setOf(
        "com.samsung.android.messaging",
        "com.google.android.apps.messaging",
        "com.android.mms",
        "com.android.messaging",
        "com.lge.message",
    )

    const val KAKAOTALK = "com.kakao.talk"

    /** 친구 채팅이 섞이는 앱은 받지 않는다. */
    val chatPackages = setOf(
        "org.telegram.messenger",
        "jp.naver.line.android",
        "com.discord",
        "com.instagram.android",
        "com.facebook.orca",
        "com.towneers.www", // 당근
        "com.google.android.gm",
        "com.samsung.android.email.provider",
    )

    fun byName(name: String): Institution? = byName[name]

    /**
     * 글에서 기관을 찾는다. 가장 앞에 나온 이름을 고르고, 같은 자리면 긴 이름을 고른다.
     * (예: "신한카드(1234)승인"은 "신한"이 아니라 "신한카드")
     */
    fun find(text: String): Institution? {
        var best: Institution? = null
        var bestIdx = Int.MAX_VALUE
        var bestLen = 0
        for (inst in all) {
            for (alias in inst.aliases) {
                val idx = text.indexOf(alias, ignoreCase = true)
                if (idx < 0) continue
                if (idx < bestIdx || (idx == bestIdx && alias.length > bestLen)) {
                    best = inst; bestIdx = idx; bestLen = alias.length
                }
            }
        }
        return best
    }

    fun isInstitutionName(text: String): Boolean {
        val t = text.trim()
        return all.any { inst -> inst.aliases.any { it.equals(t, ignoreCase = true) } } ||
            t.endsWith("은행") || t.endsWith("카드") || t.endsWith("페이") || t.endsWith("뱅크")
    }
}
