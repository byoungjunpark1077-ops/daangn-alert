package kr.alimgagyebu.core

object Categories {
    val expense = listOf("식비", "카페", "편의점", "마트·쇼핑", "선물", "리드·악기", "교통", "주거·통신", "의료", "문화·여가", "송금", "기타")
    val income = listOf("급여", "용돈·송금", "환급·이자", "기타")
    const val TRANSFER = "이체"

    private val exact = mapOf("주식회사카" to "선물", "(주)카" to "선물", "주식회사카카오선물하기" to "선물")

    private val rules: List<Pair<String, List<String>>> = listOf(
        "선물" to listOf("카카오선물", "카카오 선물", "선물하기", "기프티콘", "기프티쇼"),
        // 이름이 겹치는 곳 먼저 (GS칼텍스·GS샵은 편의점이 아님)
        "교통" to listOf("GS칼텍스", "지에스칼텍스", "GS 칼텍스"),
        "마트·쇼핑" to listOf("GS더프레시", "지에스더프레시", "GS수퍼", "지에스수퍼", "GS샵", "GSSHOP", "지에스샵", "지에스홈쇼핑", "GS홈쇼핑"),
        "카페" to listOf("스타벅스", "STARBUCKS", "커피", "투썸", "이디야", "메가엠지씨", "메가커피", "빽다방", "카페", "폴바셋", "할리스", "컴포즈", "파스쿠찌", "블루보틀", "공차", "베이커리", "파리바게뜨", "뚜레쥬르"),
        "편의점" to listOf("GS25", "GS 25", "GS리테일", "지에스", "씨스페이스", "코리아세븐", "세븐-일레븐", "7-ELEVEN", "7ELEVEN", "이마트이십사", "스토리웨이", "CU", "씨유", "세븐일레븐", "이마트24", "미니스톱", "편의점"),
        "식비" to listOf("배달의민족", "배민", "땡겨요", "요기요", "쿠팡이츠", "맥도날드", "버거킹", "롯데리아", "KFC", "맘스터치", "김밥", "식당", "치킨", "피자", "국밥", "분식", "반점", "식육", "고기", "초밥", "스시", "푸드", "레스토랑", "마라", "떡볶이", "도시락", "서브웨이"),
        "마트·쇼핑" to listOf("이마트", "홈플러스", "롯데마트", "코스트코", "쿠팡", "컬리", "다이소", "올리브영", "무신사", "11번가", "G마켓", "지마켓", "옥션", "SSG", "백화점", "아울렛", "알리", "테무", "마트", "하나로"),
        "교통" to listOf("택시", "카카오T", "카카오모빌리티", "티머니", "코레일", "SRT", "주유", "칼텍스", "SK에너지", "S-OIL", "에쓰오일", "현대오일", "버스", "지하철", "하이패스", "도로공사", "주차", "쏘카", "타다"),
        "주거·통신" to listOf("SKT", "SK텔레콤", "KT", "LGU", "유플러스", "관리비", "전기", "가스", "수도", "월세", "인터넷"),
        "의료" to listOf("병원", "의원", "약국", "치과", "한의원", "내과", "외과", "안과", "피부과"),
        "리드·악기" to listOf("REED", "LAVORO", "라보로", "VANDOREN", "반도렌", "반도린", "D'ADDARIO", "DADDARIO", "다다리오", "RICO", "리코리드", "SELMER", "셀마", "셀머", "악기", "관악기", "목관", "색소폰", "클라리넷", "오보에", "바순", "낙원상가"),
        "문화·여가" to listOf("CGV", "메가박스", "롯데시네마", "넷플릭스", "NETFLIX", "유튜브", "YOUTUBE", "멜론", "스포티파이", "티빙", "웨이브", "디즈니", "야놀자", "여기어때", "인터파크", "교보문고", "예스24", "밀리의서재", "케이티밀리", "리디", "윌라", "알라딘", "노래", "PC방", "헬스", "필라테스"),
    )

    fun guess(counterparty: String?, kind: Kind, institution: String? = null): String {
        if (kind == Kind.TRANSFER) return TRANSFER
        val c = counterparty.orEmpty()
        if (kind == Kind.INCOME) {
            return when {
                listOf("급여", "월급", "상여", "보너스").any { c.contains(it) } -> "급여"
                listOf("이자", "환급", "캐시백", "환불").any { c.contains(it) } -> "환급·이자"
                c.isNotBlank() && Regex("""[가-힣]{2,4}""").matches(c) -> "용돈·송금"
                else -> "기타"
            }
        }
        exact[c.replace(Regex("\\s+"), "")]?.let { return it }
        for ((cat, keys) in rules) {
            if (keys.any { c.contains(it, ignoreCase = true) }) return cat
        }
        // 사람 이름으로 보이면 송금 (카카오페이/토스 송금 등)
        val inst = institution?.let { Institutions.byName(it) }
        if (inst?.type == InstType.PAY && Regex("""[가-힣]{2,4}""").matches(c)) return "송금"
        return "기타"
    }
}
