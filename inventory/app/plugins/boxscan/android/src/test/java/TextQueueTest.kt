package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.Executor

/**
 * 글씨 읽기 줄 세우기(0.0.14): 한 번에 하나만 읽고(바쁘면 맡지 않아요), 엔진이 준비되지 않았으면 읽지 않고 준비를 부탁해요(번호마다 30번을 쓰지 않게).
 * 화면이 닫힌 뒤([close]) 끝난 읽기는 버려요. 엔진이 실패하거나 시간을 넘기면(null) 한 번 읽은 것으로 세요.
 */
class TextQueueTest {
    /** 맡긴 일을 시험이 부를 때까지 쥐고 있는 작업 스레드. */
    private class HeldExecutor : Executor {
        val tasks = ArrayList<Runnable>()
        override fun execute(command: Runnable) {
            tasks += command
        }
        fun runAll() {
            val now = tasks.toList()
            tasks.clear()
            now.forEach { it.run() }
        }
    }

    private class FakeReader(var lines: List<PixelLine>?, override var state: TextState = TextState.READY) : TextReader {
        var prepares = 0
        var reads = 0
        val timeouts = ArrayList<Long>()
        var closed = false
        override fun prepare() {
            prepares++
        }
        override fun read(img: Luma, timeoutMs: Long): List<PixelLine>? {
            reads++
            timeouts += timeoutMs
            return lines
        }
        override fun close() {
            closed = true
        }
    }

    private val win = TextWindows.GALAXY
    private val crop = Luma(4, 2, ByteArray(8) { 255.toByte() })

    /** 라벨 칸(u, v) 자리의 줄(자른 그림 안 픽셀, 1 L = 640px). */
    private fun at(u: Float, v: Float, text: String) = PixelLine(text, (u - win.crop.u0) * TEXT_PX_PER_L, (v - win.crop.v0) * TEXT_PX_PER_L)

    @Test
    fun oneAtATime() {
        val reader = FakeReader(listOf(at(-0.27f, -0.28f, "SM-A175NZAAKOC"), at(-0.27f, -0.63f, "위 박스 글씨")))
        val ex = HeldExecutor()
        val q = TextQueue(reader, ex)
        val got = ArrayList<Pair<String, List<TextLine>?>>()
        assertTrue(q.offer("1112223", crop, win) { n, l -> got += n to l })
        assertFalse(q.offer("4445556", crop, win) { n, l -> got += n to l }) // 읽는 중이에요
        assertTrue(q.busy)
        ex.runAll()
        assertFalse(q.busy)
        assertEquals(1, got.size)
        assertEquals("1112223", got[0].first)
        assertEquals(listOf("SM-A175NZAAKOC"), got[0].second!!.map { it.text }) // 라벨 칸 밖(위 박스)의 줄은 버려요
        assertEquals(-0.28f, got[0].second!![0].v, 0.01f)
        assertTrue(q.offer("4445556", crop, win) { n, l -> got += n to l })
        ex.runAll()
        assertEquals(listOf("1112223", "4445556"), got.map { it.first })
        assertEquals(2, q.reads)
    }

    @Test
    fun unavailableGivesNullAndPrepares() {
        // 엔진이 아직 없으면(처음 한 번 내려받는 중, 플레이 서비스가 없는 폰) 읽지 않고 준비만 부탁해요: 번호의 읽은 횟수를 쓰지 않아요
        for (state in listOf(TextState.PREPARING, TextState.UNAVAILABLE)) {
            val reader = FakeReader(listOf(at(-0.27f, -0.28f, "SM-A175NZAAKOC")), state)
            val ex = HeldExecutor()
            val q = TextQueue(reader, ex)
            var called = false
            assertFalse(q.offer("1112223", crop, win) { _, _ -> called = true })
            assertTrue(ex.tasks.isEmpty())
            assertEquals(1, reader.prepares)
            assertFalse(called)
            assertEquals(0, q.reads)
            // 준비되면 읽어요
            reader.state = TextState.READY
            assertTrue(q.offer("1112223", crop, win) { _, _ -> called = true })
            ex.runAll()
            assertTrue(called)
        }
        // 준비된 줄 알았는데 엔진이 없다고 하면(null) 한 번 읽은 것으로 세고 null을 넘겨요
        val gone = FakeReader(null)
        val ex = HeldExecutor()
        val q = TextQueue(gone, ex)
        var result: List<TextLine>? = listOf()
        assertTrue(q.offer("1112223", crop, win) { _, l -> result = l })
        ex.runAll()
        assertNull(result)
    }

    @Test
    fun lateResultDropped() {
        val reader = FakeReader(listOf(at(-0.27f, -0.28f, "SM-A175NZAAKOC")))
        val ex = HeldExecutor()
        val q = TextQueue(reader, ex)
        var called = false
        assertTrue(q.offer("1112223", crop, win) { _, _ -> called = true })
        q.close() // [완료]·화면 닫힘
        ex.runAll()
        assertFalse(called)
        assertTrue(reader.closed)
        assertFalse(q.offer("1112223", crop, win) { _, _ -> called = true }) // 닫힌 뒤에는 맡지 않아요
        assertTrue(ex.tasks.isEmpty())
    }

    @Test
    fun timeoutCountsAsFailure() {
        // 20초 안에 못 읽으면(가짜는 null) 한 번 읽은 것으로 세고 null
        val reader = FakeReader(null)
        val ex = HeldExecutor()
        val q = TextQueue(reader, ex)
        var got: Pair<String, List<TextLine>?>? = null
        assertTrue(q.offer("1112223", crop, win) { n, l -> got = n to l })
        ex.runAll()
        assertEquals("1112223" to null, got)
        assertEquals(1, q.reads)
        assertFalse(q.busy)
        // 엔진이 예외를 던져도 찍는 화면은 꺼지지 않아요(그 읽기만 버려요)
        val boom = object : TextReader {
            override val state = TextState.READY
            override fun prepare() {}
            override fun read(img: Luma, timeoutMs: Long): List<PixelLine>? = throw IllegalStateException("엔진 오류")
            override fun close() {}
        }
        val q2 = TextQueue(boom, ex)
        var got2: Pair<String, List<TextLine>?>? = null
        assertTrue(q2.offer("1112223", crop, win) { n, l -> got2 = n to l })
        ex.runAll()
        assertEquals("1112223" to null, got2)
        assertTrue(q2.offer("1112223", crop, win) { _, _ -> })
    }

    @Test
    fun throwingDoneDropsOnlyThatRead() {
        // 최종 검토 A3: 읽은 줄을 표에 넣다가 예외가 나도(파싱 오류) 찍는 화면은 꺼지지 않아요: 그 읽기만 버리고 다음 읽기를 맡아요
        val reader = FakeReader(listOf(at(-0.27f, -0.28f, "SM-A175NZAAKOC")))
        val q = TextQueue(reader, Executor { it.run() }) // 바로 도는 작업 스레드: 예외가 새면 이 시험이 그 예외로 실패해요
        assertTrue(q.offer("1112223", crop, win) { _, _ -> throw IllegalStateException("파싱 오류") })
        assertFalse(q.busy)
        val got = ArrayList<String>()
        assertTrue(q.offer("4445556", crop, win) { n, _ -> got += n })
        assertEquals(listOf("4445556"), got)
        assertEquals(2, q.reads)
    }

    @Test
    fun doneBeforeSlotFrees() {
        // 읽은 것을 표에 넣고 나서야 다음 읽기를 맡아요(설계 점검 1.6): 표에 들어가기 전에 같은 번호를 또 고르지 않게
        val reader = FakeReader(listOf(at(-0.27f, -0.28f, "SM-A175NZAAKOC")))
        val ex = HeldExecutor()
        val q = TextQueue(reader, ex)
        var busyInDone: Boolean? = null
        var offeredInDone: Boolean? = null
        assertTrue(
            q.offer("1112223", crop, win) { _, _ ->
                busyInDone = q.busy
                offeredInDone = q.offer("4445556", crop, win) { _, _ -> }
            },
        )
        ex.runAll()
        assertEquals(true, busyInDone)
        assertEquals(false, offeredInDone)
        assertFalse(q.busy)
        assertEquals(1, q.reads)
    }

    @Test
    fun slowReadIsUsed() {
        // 엔진이 끝날 때까지(20초까지) 기다리고 늦게 온 결과도 써요(설계 점검 1.6: 느린 폰에서 읽기를 버리지 않게, 라벨은 그동안 바뀌지 않아요)
        assertEquals(20_000L, TEXT_READ_CAP_MS)
        val reader = FakeReader(listOf(at(-0.27f, -0.28f, "SM-A175NZAAKOC")))
        val ex = HeldExecutor()
        val q = TextQueue(reader, ex)
        var got: List<TextLine>? = null
        assertTrue(q.offer("1112223", crop, win) { _, l -> got = l })
        ex.runAll()
        assertEquals(listOf(TEXT_READ_CAP_MS), reader.timeouts)
        assertEquals(listOf("SM-A175NZAAKOC"), got!!.map { it.text })
    }

    @Test
    fun moduleNeedsInternet() {
        // 글씨 읽기 부품이 없고 인터넷도 없으면 NEEDS_INTERNET("인터넷에 연결해 주세요"), 인터넷이 있으면 내려받기를 부탁하고 PREPARING.
        // 부품이 없는 동안 인터넷이 있으면 2분마다 다시 부탁해요(설계 점검 1.8)
        assertEquals(TextState.READY, ModuleCheck.state(available = true, online = false))
        assertEquals(TextState.NEEDS_INTERNET, ModuleCheck.state(available = false, online = false))
        assertEquals(TextState.PREPARING, ModuleCheck.state(available = false, online = true))
        assertTrue(ModuleCheck.askInstall(available = false, online = true, lastAskAt = null, now = 5_000L))
        assertFalse(ModuleCheck.askInstall(available = false, online = true, lastAskAt = 5_000L, now = 5_000L + 119_999L))
        assertTrue(ModuleCheck.askInstall(available = false, online = true, lastAskAt = 5_000L, now = 5_000L + 120_000L))
        assertFalse(ModuleCheck.askInstall(available = false, online = false, lastAskAt = null, now = 5_000L))
        assertFalse(ModuleCheck.askInstall(available = true, online = true, lastAskAt = null, now = 5_000L))
        // 엔진이 남긴 마지막 실패 까닭은 줄 세우기로 보여요(보고서 text.error)
        val failing = object : TextReader {
            override val state = TextState.NEEDS_INTERNET
            override val lastError = "부품 없음 · 인터넷 없음"
            override fun prepare() {}
            override fun read(img: Luma, timeoutMs: Long): List<PixelLine>? = null
            override fun close() {}
        }
        assertEquals("부품 없음 · 인터넷 없음", TextQueue(failing, HeldExecutor()).error)
        assertNull(TextQueue(FakeReader(null), HeldExecutor()).error)
    }
}
