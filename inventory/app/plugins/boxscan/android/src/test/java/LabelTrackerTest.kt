package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * 라벨 글씨 표 모으기(0.0.14): 읽을 때마다 한 표, 아는 색이면 두 표, 표와 어긋난 읽기는 의심 하나.
 * 가장 많은 값이 2표 이상이고 (나머지 + 의심)의 3배 이상일 때만 정해요.
 * 찍는 화면은 아직 정해지지 않은 번호 가운데 가장 덜 읽은 것을 먼저, 정해진 번호는 10번까지 가장 나중에 골라요(같은 번호는 1초 안에 다시 안 읽어요).
 */
@RunWith(RobolectricTestRunner::class) // 보고서(org.json)
class LabelTrackerTest {
    private val a17 = LabelText("갤럭시", "SM-A175NZAA", "SM-A175NZAA", ModelName("갤럭시 A17", "그레이", "128GB"), sure = true)
    private val a17doubt = a17.copy(sure = false, doubt = true)
    private val a17black = LabelText("갤럭시", "SM-A175NZKA", "SM-A175NZKA", ModelName("갤럭시 A17", "블랙", "128GB"), sure = true)
    private val ip = LabelText("아이폰", "IPHONE|19 PRO|BLACK|256GB", "MJRP4KH/A", ModelName("아이폰 19 Pro", "블랙", "256GB"), sure = false)

    /** 시험 시계(ms). */
    private var now = 0L
    private fun tracker() = LabelTracker { now }

    @Test
    fun oneSureReadSettles() {
        val t = tracker()
        t.see("1112223", a17)
        assertEquals(a17, t.settled("1112223"))
    }

    @Test
    fun settledKeepsSelfDist() {
        val t = tracker()
        t.see("1112223", a17.copy(selfDist = true))
        assertTrue(t.settled("1112223")!!.selfDist)
        val u = tracker()
        u.see("1112223", a17.copy(sure = false))
        now += 1_000
        u.see("1112223", a17.copy(sure = false, selfDist = true))
        assertTrue(u.settled("1112223")!!.selfDist)
        val plain = tracker()
        plain.see("1112223", a17)
        assertFalse(plain.settled("1112223")!!.selfDist)
    }

    @Test
    fun twoPlainReadsSettle() {
        val t = tracker()
        t.see("QW3RT5YU8P", ip.copy(key = null))
        assertNull(t.settled("QW3RT5YU8P"))
        now += 1_000
        t.see("QW3RT5YU8P", ip)
        assertEquals("IPHONE|19 PRO|BLACK|256GB", t.settled("QW3RT5YU8P")!!.vote)
    }

    @Test
    fun onePlainReadDoesNot() {
        val t = tracker()
        t.see("QW3RT5YU8P", ip)
        assertNull(t.settled("QW3RT5YU8P"))
        assertTrue(t.wantsRead("QW3RT5YU8P"))
    }

    @Test
    fun conflictNeedsThreeToOne() {
        val t = tracker()
        t.see("1112223", a17) // 2표
        t.see("1112223", a17black.copy(sure = false)) // 1표
        assertNull(t.settled("1112223"))
        t.see("1112223", a17) // 4표 : 1표
        val got = t.settled("1112223")!!
        assertEquals("SM-A175NZAA", got.vote)
        assertTrue(got.sure)
    }

    @Test
    fun doubtsCountAgainst() {
        val t = tracker()
        t.see("1112223", a17doubt) // 의심 하나(표와 어긋난 읽기)
        t.see("1112223", a17) // 2표 : 의심 1 → 3배가 안 돼요
        assertNull(t.settled("1112223"))
        assertEquals(1, t.doubts("1112223"))
        t.see("1112223", a17) // 4표 : 1
        assertEquals("SM-A175NZAA", t.settled("1112223")!!.vote)
    }

    @Test
    fun nullReadsCountAttemptsOnly() {
        val t = tracker()
        t.see("1112223", null)
        t.see("1112223", null)
        assertEquals(2, t.attempts("1112223"))
        assertEquals(0, t.doubts("1112223"))
        assertNull(t.settled("1112223"))
    }

    @Test
    fun stopsAfterThirty() {
        val t = tracker()
        repeat(MAX_TEXT_READS - 1) { t.see("1112223", null) }
        assertTrue(t.wantsRead("1112223"))
        t.see("1112223", null)
        assertFalse(t.wantsRead("1112223"))
    }

    @Test
    fun givenUpAfterThirty() {
        val t = tracker()
        repeat(MAX_TEXT_READS - 1) { t.see("1112223", null) }
        assertFalse(t.givenUp("1112223"))
        t.see("1112223", null)
        assertTrue(t.givenUp("1112223"))
        // 정해진 번호는 그만 읽어도 포기가 아니에요
        val u = tracker()
        u.see("4445556", a17)
        repeat(CONFIRM_READS) { u.see("4445556", null) }
        assertFalse(u.wantsRead("4445556"))
        assertFalse(u.givenUp("4445556"))
        assertFalse(tracker().givenUp("7778889"))
    }

    @Test
    fun settledKeepsReadingThenUnsettles() {
        val t = tracker()
        t.see("1112223", a17) // 정해짐
        // 정해져도 더 읽어요(가장 나중 순서): 어긋난 읽기가 오면 다시 안 정해지게
        assertTrue(t.wantsRead("1112223"))
        now += 1_000
        assertEquals("1112223", t.pick(listOf("1112223")))
        // 아직 안 정해진 번호가 보이면 그것 먼저(덜 읽은 것보다도)
        t.see("7778889", null, at = now)
        t.see("7778889", null, at = now)
        now += 1_000
        assertEquals("7778889", t.pick(listOf("1112223", "7778889")))
        // 어긋난 읽기가 오면 다시 안 정해져요
        t.see("1112223", a17doubt)
        assertNull(t.settled("1112223"))
        // 정해진 번호는 정해진 뒤 10번 더 읽으면 그만
        val u = tracker()
        u.see("4445556", a17)
        repeat(CONFIRM_READS - 1) { u.see("4445556", null) }
        assertTrue(u.wantsRead("4445556"))
        u.see("4445556", null)
        assertFalse(u.wantsRead("4445556"))
    }

    @Test
    fun lateSettleStillConfirmed() {
        // 최종 검토 C4: 늦게(10번째 읽기에) 정해져도 정해진 뒤 10번 더 읽어요(잘못 읽은 것이면 다음 읽기가 다시 안 정해지게)
        val t = tracker()
        repeat(CONFIRM_READS - 1) { t.see("1112223", null) }
        t.see("1112223", a17)
        assertEquals(a17, t.settled("1112223"))
        assertTrue(t.wantsRead("1112223"))
        repeat(CONFIRM_READS - 1) { t.see("1112223", null) }
        assertTrue(t.wantsRead("1112223"))
        t.see("1112223", null)
        assertFalse(t.wantsRead("1112223"))
        // 다시 안 정해지면 30번까지 읽고, 그 사이에 또 정해지면 그때부터 10번 더
        val u = tracker()
        u.see("4445556", a17) // 1번째에 정해짐
        u.see("4445556", a17doubt) // 다시 안 정해짐
        assertNull(u.settled("4445556"))
        repeat(20) { u.see("4445556", null) }
        u.see("4445556", a17) // 23번째: 4표 : 의심 1 → 다시 정해짐
        assertEquals(a17, u.settled("4445556"))
        repeat(CONFIRM_READS - 1) { u.see("4445556", null) }
        assertTrue(u.wantsRead("4445556"))
        u.see("4445556", null)
        assertFalse(u.wantsRead("4445556"))
    }

    @Test
    fun pickFewestAttemptsUnsettled() {
        val t = tracker()
        t.see("1112223", null)
        t.see("1112223", null)
        t.see("7778889", null)
        now += 1_000
        assertEquals("7778889", t.pick(listOf("1112223", "7778889")))
        assertEquals("QW3RT5YU8P", t.pick(listOf("1112223", "QW3RT5YU8P")))
        assertNull(t.pick(emptyList()))
    }

    @Test
    fun readGapFirstSightIsImmediate() {
        val t = tracker()
        t.see("1112223", null, at = 5_000)
        assertNull(t.pick(listOf("1112223"), now = 5_300))
        assertEquals("1112223", t.pick(listOf("1112223"), now = 6_000))
        // 처음 보는 번호는 바로
        assertEquals("7778889", t.pick(listOf("1112223", "7778889"), now = 5_300))
    }

    @Test
    fun iphonePartNeedsTwoReads() {
        val t = tracker()
        t.see("QW3RT5YU8P", ip)
        t.see("QW3RT5YU8P", ip.copy(key = null))
        // 정해졌지만 부품 번호는 한 번만 읽혀서 라벨 열쇠로 안 써요
        assertNull(t.settled("QW3RT5YU8P")!!.key)
        t.see("QW3RT5YU8P", ip)
        assertEquals("MJRP4KH/A", t.settled("QW3RT5YU8P")!!.key)
        // 다른 부품 번호가 끼면 안 써요
        t.see("QW3RT5YU8P", ip.copy(key = "MJRQ4KH/A"))
        assertNull(t.settled("QW3RT5YU8P")!!.key)
        // 갤럭시 라벨 열쇠는 표를 모은 값 자체라 한 번이어도 써요
        val g = tracker()
        g.see("1112223", a17)
        assertEquals("SM-A175NZAA", g.settled("1112223")!!.key)
    }

    @Test
    fun galaxyEditUsesTypedNumber() {
        val t = tracker()
        t.see("1112223", a17)
        // 갤럭시는 고친 번호의 라벨만(번호에 검사 글자가 있어서 고친 것은 다른 박스예요)
        assertNull(t.labelFor(Phone("갤럭시", "1112228", "고침", original = "1112223")))
        t.see("1112228", a17black)
        assertEquals(a17black, t.labelFor(Phone("갤럭시", "1112228", "고침", original = "1112223")))
        assertEquals(a17, t.labelFor(Phone("갤럭시", "1112223", "자동")))
        // 아이폰은 두 글자까지 고친 것이면 잘못 읽힌 것을 고친 것: 읽힌 라벨의 것
        t.see("QW3RT5YU8P", ip)
        t.see("QW3RT5YU8P", ip)
        assertEquals("IPHONE|19 PRO|BLACK|256GB", t.labelFor(Phone("아이폰", "QW3RT5YU8X", "고침", original = "QW3RT5YU8P"))!!.vote)
        assertNull(t.labelFor(Phone("아이폰", "ZZZRT5YU8X", "고침", original = "QW3RT5YU8P")))
        // 브랜드가 다르면 그 라벨이 아니에요
        assertNull(t.labelFor(Phone("아이폰", "1112223", "자동")))
    }

    @Test
    fun reportMasksNumberAndSerials() {
        val t = tracker()
        t.see(
            "QW3RT5YU8P",
            ip,
            listOf(
                TextLine("MJRP4KH/A iPhone 19 Pro, Black, 256GB", 0.3f, -0.46f),
                TextLine("IMEI1: 350000000000001", 0f, -0.4f),
                TextLine("Serial QW3RT5YU8P R5CY12AB34C", 0f, -0.35f),
            ),
        )
        val report = t.report("QW3RT5YU8P")
        val r = report.getJSONArray("text").getString(0)
        assertTrue(r, r.contains("MJRP4KH/A iPhone 19 Pro"))
        assertTrue(r, r.contains("IMEI1: ###############"))
        assertFalse(r, r.contains("350000000000001"))
        assertFalse(r, r.contains("QW3RT5YU8P")) // 그 박스 번호
        assertFalse(r, r.contains("R5CY12AB34C")) // 숫자가 4자 넘게 섞인 8자 넘는 낱말(일련번호 모양)
        assertEquals(1, report.getInt("reads"))
        assertEquals(0, report.getInt("doubts"))
        // 갤럭시 모델 줄은 그대로(숫자가 셋뿐)
        val g = tracker()
        g.see("1112223", a17, listOf(TextLine("SM-A175NZAAKOC", -0.3f, -0.3f)))
        assertTrue(g.report("1112223").toString().contains("SM-A175NZAAKOC"))
    }

    // ---- 완성본(0.1.0-6): 읽는 차례·가까이 오면 다시 읽기·또렷한 라벨 ----

    @Test
    fun namedBoxesAreReadLater() {
        val t = tracker()
        t.see("1112223", null) // 이름 없는 박스: 한 번 읽음
        now += 1_000
        // 이름이 이미 다 나온 박스(모델 코드·같은 모델)는 덜 읽었어도 이름 없는 박스 다음이에요
        assertEquals("1112223", t.pick(listOf("7778889", "1112223"), later = setOf("7778889")))
        assertEquals("7778889", t.pick(listOf("7778889"), later = setOf("7778889")))
        assertEquals("7778889", t.pick(listOf("7778889", "1112223"))) // 그런 것이 없으면 전처럼 덜 읽은 것 먼저
        // 글씨가 정해진 번호는 그래도 가장 나중
        t.see("4445556", a17)
        now += 1_000
        assertEquals("7778889", t.pick(listOf("4445556", "7778889"), later = setOf("7778889")))
    }

    @Test
    fun comingCloserRevivesAGivenUpBox() {
        val t = tracker()
        repeat(MAX_TEXT_READS) { t.see("1112223", null, scale = 220f) }
        assertTrue(t.givenUp("1112223"))
        assertFalse(t.wantsRead("1112223"))
        now += 1_000
        // 1.25배가 안 되게 가까워진 것으로는 다시 읽지 않아요
        assertNull(t.pick(listOf("1112223"), scales = mapOf("1112223" to 260f)))
        assertTrue(t.givenUp("1112223"))
        // 1.25배 넘게 가까이 오면 30번 더
        assertEquals("1112223", t.pick(listOf("1112223"), scales = mapOf("1112223" to 280f)))
        assertFalse(t.givenUp("1112223"))
        repeat(MAX_TEXT_READS) { t.see("1112223", null, scale = 280f) }
        assertTrue(t.givenUp("1112223"))
        // 더 가까이 올 때마다 30번씩, 모두 합쳐 4배(120번)까지만
        now += 1_000
        assertEquals("1112223", t.pick(listOf("1112223"), scales = mapOf("1112223" to 2000f)))
        repeat(MAX_TEXT_READS * 2) { t.see("1112223", null, scale = 2000f) }
        assertFalse(t.wantsRead("1112223"))
        assertEquals(MAX_TEXT_READS * 4, t.attempts("1112223"))
        // 멀어졌다가 처음 크기로 돌아온 것은 가까이 온 것이 아니에요
        val u = tracker()
        repeat(MAX_TEXT_READS) { u.see("4445556", null, scale = 500f) }
        now += 1_000
        assertNull(u.pick(listOf("4445556"), scales = mapOf("4445556" to 250f)))
        assertNull(u.pick(listOf("4445556"), scales = mapOf("4445556" to 500f)))
        // 크기를 모르는 읽기(사진에서 읽기)는 전처럼 30번
        val v = tracker()
        repeat(MAX_TEXT_READS) { v.see("7778889", null) }
        assertFalse(v.wantsRead("7778889"))
    }

    @Test
    fun readGapHalfSecond() {
        val t = tracker()
        t.see("1112223", null, at = 5_000)
        assertNull(t.pick(listOf("1112223"), now = 5_400))
        assertEquals("1112223", t.pick(listOf("1112223"), now = 5_500))
    }

    @Test
    fun strongNeedsFourVotesAndNoDissent() {
        val t = tracker()
        t.see("1112223", a17) // 아는 색 한 번 = 두 표
        assertFalse(t.strong("1112223"))
        t.see("1112223", a17) // 네 표
        assertTrue(t.strong("1112223"))
        t.see("1112223", a17black.copy(sure = false)) // 다른 값 한 표
        assertFalse(t.strong("1112223"))
        val u = tracker()
        repeat(4) { u.see("4445556", a17.copy(sure = false)) }
        assertTrue(u.strong("4445556"))
        u.see("4445556", null) // 표가 없는 읽기는 상관없어요
        assertTrue(u.strong("4445556"))
        u.see("4445556", a17doubt)
        assertFalse(u.strong("4445556"))
        assertFalse(tracker().strong("7778889"))
    }

    @Test
    fun cutOffReadsHaveTheirOwnBudget() {
        // 완성본 검토 S1: 라벨이 화면 밖으로 조금 잘린 채 읽은 것은 따로 세요. 잘린 읽기를 다 써도, 라벨이 다 보이면 처음부터 읽어요
        val t = tracker()
        repeat(MAX_TEXT_READS) {
            now += READ_GAP_MS
            t.see("1112223", null, scale = 600f, partial = true)
        }
        now += READ_GAP_MS
        assertFalse(t.wantsRead("1112223", partial = true))
        assertTrue(t.wantsRead("1112223"))
        assertFalse(t.givenUp("1112223"))
        assertNull(t.pick(listOf("1112223"), now, partial = setOf("1112223")))
        assertEquals("1112223", t.pick(listOf("1112223"), now))
        assertEquals(MAX_TEXT_READS, t.report("1112223").optInt("partial", -1))
        assertEquals(MAX_TEXT_READS, t.report("1112223").getInt("reads"))
        // 다 보이는 라벨도 읽을 만큼 읽어서 안 정해지면 그만 읽어요
        repeat(MAX_TEXT_READS) {
            now += READ_GAP_MS
            t.see("1112223", null, scale = 600f)
        }
        now += READ_GAP_MS
        assertFalse(t.wantsRead("1112223"))
        assertTrue(t.givenUp("1112223"))
        assertNull(t.pick(listOf("1112223"), now))
        assertEquals(MAX_TEXT_READS, t.report("1112223").optInt("partial", -1))
        assertEquals(MAX_TEXT_READS * 2, t.report("1112223").getInt("reads"))
    }
}
