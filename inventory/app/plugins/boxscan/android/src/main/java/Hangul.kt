package kr.goodphone.boxscan

/**
 * 한글 자모 도우미(0.0.15). 색 이름 '비슷함' 판정에 써요:
 * 글씨 엔진이 `코발트 바이올렛`을 `코발트 바이울렛`으로 읽은 것처럼 자모 하나만 다른 글을 알아보려고 음절을 자모로 풀어서 견줘요.
 */
internal object Hangul {
    /**
     * 한글 음절(`가` ~ `힣`)을 초성·중성·종성(받침이 있을 때만)으로 풀어요. 빈칸은 빼고, 그 밖의 글자는 그대로 둬요.
     * (음절 번호 i = 글자 − 0xAC00, 초성 = i / 588, 중성 = (i % 588) / 28, 종성 = i % 28)
     */
    fun jamo(s: String): String {
        val out = StringBuilder(s.length * 3)
        for (c in s) {
            when {
                c.isWhitespace() -> Unit
                c in SYLLABLE_FIRST..SYLLABLE_LAST -> {
                    val i = c - SYLLABLE_FIRST
                    out.append((LEAD_BASE + i / PER_LEAD).toChar())
                    out.append((VOWEL_BASE + i % PER_LEAD / PER_VOWEL).toChar())
                    val tail = i % PER_VOWEL
                    if (tail != 0) out.append((TAIL_BASE + tail).toChar())
                }
                else -> out.append(c)
            }
        }
        return out.toString()
    }

    /**
     * [whole] 전체와 [text]의 앞부분 가운데 가장 가까운 것의 편집 거리(바뀜·빠짐·더함이 하나씩).
     * [text] 뒤에 다른 글이 붙어 있어도 돼요. 빈 앞부분도 쳐서, 가장 멀어도 [whole]의 길이예요.
     */
    fun prefixDistance(whole: String, text: String): Int {
        // row[j] = whole의 앞 i자와 text의 앞 j자 사이의 편집 거리
        var row = IntArray(text.length + 1) { it }
        for (i in 1..whole.length) {
            val next = IntArray(text.length + 1)
            next[0] = i
            for (j in 1..text.length) {
                val swap = row[j - 1] + if (whole[i - 1] == text[j - 1]) 0 else 1
                next[j] = minOf(swap, row[j] + 1, next[j - 1] + 1)
            }
            row = next
        }
        return row.min()
    }

    private const val SYLLABLE_FIRST = '가' // 가
    private const val SYLLABLE_LAST = '힣' // 힣
    private const val LEAD_BASE = 0x1100 // 초성 ㄱ
    private const val VOWEL_BASE = 0x1161 // 중성 ㅏ
    private const val TAIL_BASE = 0x11A7 // 종성 번호 1(ㄱ)이 U+11A8
    private const val PER_LEAD = 588 // 초성 하나에 음절 21 × 28개
    private const val PER_VOWEL = 28 // 중성 하나에 음절 28개(받침 없음 + 받침 27개)
}
