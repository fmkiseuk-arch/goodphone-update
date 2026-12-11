package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 한글 자모 도우미(0.0.15): 음절을 자모로 풀기, 읽은 글의 앞부분과 견준 편집 거리. 색 이름 '비슷함' 판정에 써요.
 * 글은 모두 색 이름이에요(번호·IMEI 없음).
 */
class HangulTest {
    private fun j(s: String) = Hangul.jamo(s)

    @Test fun jamoSplitsSyllables() {
        assertEquals("올", j("올"))              // ㅇ ㅗ ㄹ
        assertEquals("가", j("가"))                    // 받침이 없으면 둘
        assertEquals(17, j("코발트 바이올렛").length)             // 빈칸은 빼요
        assertEquals(10, j("그라파이트").length)
        assertEquals("A1" + j("가"), j("A1 가"))                 // 한글이 아닌 글자는 그대로
    }

    @Test fun prefixDistanceIgnoresWhatFollows() {
        assertEquals(0, Hangul.prefixDistance(j("블랙"), j("블랙")))
        assertEquals(0, Hangul.prefixDistance(j("그라파이트"), j("그라파이트제조연월")))
        assertEquals(1, Hangul.prefixDistance(j("코발트바이올렛"), j("코발트바이울렛")))
        assertEquals(1, Hangul.prefixDistance(j("코발트바이올렛"), j("코발트바이울렛제조연월")))
        assertEquals(2, Hangul.prefixDistance(j("코발트바이올렛"), j("코발트바이울랫")))
        assertEquals(1, Hangul.prefixDistance(j("티타늄블루"), j("티타늄블럭")))
        assertEquals(1, Hangul.prefixDistance(j("코발트바이올렛"), j("코발트바이오렛")))   // 자모 하나 빠짐(받침 ㄹ)
        assertEquals(1, Hangul.prefixDistance(j("코발트바이올렛"), j("코발트바잉올렛")))   // 자모 하나 더함(받침 ㅇ)
        assertEquals(6, Hangul.prefixDistance(j("블랙"), ""))      // 블랙 = 자모 6개
        assertEquals(0, Hangul.prefixDistance("", j("블랙")))
    }
}
