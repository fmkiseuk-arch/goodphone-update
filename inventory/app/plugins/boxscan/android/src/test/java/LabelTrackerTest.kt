package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * 라벨 글씨 표 모으기(0.0.14): 읽을 때마다 한 표, 아는 색이면 두 표. 가장 많은 값이 2표 이상이고 나머지의 3배 이상일 때만 정해요.
 * 찍는 화면은 아직 정해지지 않은 번호 가운데 가장 덜 읽은 것을 골라 읽어요(한 번호는 30번까지).
 */
@RunWith(RobolectricTestRunner::class) // 보고서(org.json)
class LabelTrackerTest {
    private val a17 = LabelText("갤럭시", "SM-A175NZAA", "SM-A175NZAA", ModelName("갤럭시 A17", "그레이", "128GB"), sure = true)
    private val a17plain = a17.copy(sure = false)
    private val a17black = LabelText("갤럭시", "SM-A175NZKA", "SM-A175NZKA", ModelName("갤럭시 A17", "블랙", "128GB"), sure = false)
    private val ip = LabelText("아이폰", "IPHONE|19 PRO|BLACK|256GB", "MJRP4KH/A", ModelName("아이폰 19 Pro", "블랙", "256GB"), sure = false)

    @Test
    fun oneSureReadSettles() {
        val t = LabelTracker()
        t.see("1112223", a17)
        assertEquals(a17, t.settled("1112223"))
        assertFalse(t.wantsRead("1112223"))
    }

    @Test
    fun twoPlainReadsSettle() {
        val t = LabelTracker()
        t.see("QW3RT5YU8P", ip.copy(key = null))
        assertNull(t.settled("QW3RT5YU8P"))
        t.see("QW3RT5YU8P", ip)
        val got = t.settled("QW3RT5YU8P")!!
        assertEquals("IPHONE|19 PRO|BLACK|256GB", got.vote)
        assertEquals("MJRP4KH/A", got.key) // 열쇠는 읽힌 것 가운데서
    }

    @Test
    fun onePlainReadDoesNot() {
        val t = LabelTracker()
        t.see("1112223", a17plain)
        assertNull(t.settled("1112223"))
        assertTrue(t.wantsRead("1112223"))
    }

    @Test
    fun conflictNeedsThreeToOne() {
        val t = LabelTracker()
        t.see("1112223", a17) // 2표
        t.see("1112223", a17black) // 1표
        assertNull(t.settled("1112223"))
        t.see("1112223", a17plain) // 3표 : 1표
        val got = t.settled("1112223")!!
        assertEquals("SM-A175NZAA", got.vote)
        assertTrue(got.sure)
    }

    @Test
    fun nullReadsCountAttemptsOnly() {
        val t = LabelTracker()
        t.see("1112223", null)
        t.see("1112223", null)
        assertEquals(2, t.attempts("1112223"))
        assertNull(t.settled("1112223"))
    }

    @Test
    fun stopsAfterThirty() {
        val t = LabelTracker()
        repeat(MAX_TEXT_READS - 1) { t.see("1112223", null) }
        assertTrue(t.wantsRead("1112223"))
        t.see("1112223", null)
        assertFalse(t.wantsRead("1112223"))
    }

    @Test
    fun pickFewestAttemptsUnsettled() {
        val t = LabelTracker()
        t.see("1112223", null)
        t.see("1112223", null)
        t.see("7778889", null)
        t.see("4445556", a17) // 정해짐
        assertEquals("7778889", t.pick(listOf("1112223", "7778889", "4445556")))
        assertEquals("QW3RT5YU8P", t.pick(listOf("1112223", "QW3RT5YU8P")))
        assertNull(t.pick(listOf("4445556")))
        assertNull(t.pick(emptyList()))
    }

    @Test
    fun editedNumberRule() {
        val t = LabelTracker()
        t.see("1112223", a17)
        // 잘못 읽힌 것을 고침(두 글자까지): 읽힌 라벨의 것
        assertEquals(a17, t.labelFor(Phone("갤럭시", "1112228", "고침", original = "1112223")))
        // 다른 박스 번호로 바꿈: 고친 번호의 것만(없으면 null)
        assertNull(t.labelFor(Phone("갤럭시", "9990001", "고침", original = "1112223")))
        // 브랜드가 다르면 그 라벨이 아니에요
        assertNull(t.labelFor(Phone("아이폰", "1112223", "자동")))
        assertEquals(a17, t.labelFor(Phone("갤럭시", "1112223", "자동")))
    }

    @Test
    fun reportMasksLongDigits() {
        val t = LabelTracker()
        t.see("1112223", a17plain, listOf(TextLine("SM-A175NZAAKOC", -0.3f, -0.3f), TextLine("IMEI1: 350000000000001", 0f, -0.1f)))
        val r = t.report("1112223").toString()
        assertTrue(r, r.contains("SM-A175NZAAKOC"))
        assertTrue(r, r.contains("IMEI1: ###############"))
        assertFalse(r, r.contains("350000000000001"))
        assertTrue(r, r.contains("\"reads\":1"))
    }
}
