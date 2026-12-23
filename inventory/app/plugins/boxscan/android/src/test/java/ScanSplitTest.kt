package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.nio.ByteBuffer
import java.util.Random
import java.util.concurrent.BrokenBarrierException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/** 한 장을 막대 · 네모 · 뒤집힌 색으로 나눠 여러 스레드가 같이 읽기. 진짜 엔진은 폰에서만 돌아서 가짜([WorldParts])로 봐요. 번호는 모두 가짜예요. */
class ScanSplitTest {
    private fun withCrew(parts: PartReader, job: (SplitEngine) -> Unit) {
        val engine = SplitEngine(parts, ScanCrew())
        try {
            job(engine)
        } finally {
            engine.close()
        }
        assertTrue("다 읽고 닫으면 돕는 스레드가 남지 않아요", crewGone())
    }

    /** 갤럭시 라벨 하나(같은 값의 줄 바코드 둘은 기울어서 감싼 네모가 겹쳐요), 검은 갤럭시 라벨의 네모 코드, 아이폰 라벨, QR. */
    private val scene = listOf(
        Code(labelBar(FakeLabel.A17, "CODE_128", 200f, 100f, deg = 12f)),
        Code(labelBar(FakeLabel.A17, "CODE_128", 196f, 122f, deg = 12f)),
        Code(labelBar(FakeLabel.DM, "DATA_MATRIX", 400f, 110f, len = 30f)),
        Code(labelBar(FakeLabel.EAN_A, "EAN_13", 330f, 60f, len = 120f)),
        Code(labelBar(FakeLabel.galaxy("RFC4445556"), "DATA_MATRIX", 560f, 200f, len = 30f), dark = true),
        Code(labelBar(FakeLabel.IPHONE_A, "CODE_128", 250f, 300f)),
        Code(labelBar(FakeLabel.UPC_A, "UPC_A", 420f, 280f, len = 90f)),
        Code(labelBar("https://example.com", "QR_CODE", 100f, 400f, len = 40f)),
    )

    @Test fun reading_in_three_parts_gives_the_same_answer_as_reading_at_once() {
        val random = Random(7)
        repeat(60) { round ->
            val world = if (round == 0) scene else scene.shuffled(random).take(1 + random.nextInt(scene.size))
            // 한꺼번에 시킨 엔진: 보이는 것을 위에서 아래로
            val want = world.map { it.read.copy(tMs = 5) }.sortedWith(compareBy({ it.box.t }, { it.box.l }))
            withCrew(WorldParts(world)) { assertEquals(want, it.read(TestFrame(), 5)) }
            assertEquals("혼자 차례로 읽어도", want, SplitEngine(WorldParts(world), null).read(TestFrame(), 5))
        }
    }

    @Test fun a_picture_is_read_the_same_way() {
        val picture = Luma(640, 480, ByteArray(640 * 480) { 230.toByte() })
        withCrew(WorldParts(scene)) { shared ->
            val got = shared.read(picture)
            assertEquals(scene.size, got.size)
            assertEquals(SplitEngine(WorldParts(scene), null).read(picture), got)
        }
    }

    // 검은 라벨(갤럭시 S947N)의 흰 막대: 엔진은 막대를 뒤집힌 색으로 찾지 않아서, 뒤집은 그림에서 막대도 읽어요. 검은 라벨이 안 보이면 하지 않아요.
    @Test fun white_bars_on_a_black_label_are_read_too() {
        val black = listOf(
            Code(labelBar(FakeLabel.S947, "CODE_128", 200f, 100f), dark = true),
            Code(labelBar(FakeLabel.galaxy("RFC4445556"), "DATA_MATRIX", 400f, 110f, len = 30f), dark = true),
            Code(labelBar(FakeLabel.EAN_A, "EAN_13", 330f, 60f, len = 120f), dark = true),
        )
        val picture = Luma(640, 480, ByteArray(640 * 480) { 230.toByte() })
        for (read in listOf<(SplitEngine) -> List<RawRead>>({ it.read(TestFrame(), 0) }, { it.read(picture) })) {
            // 두 줄에만 나온 헛값은 받지 않아요
            val stray = Code(labelBar(FakeLabel.EAN_B, "EAN_13", 330f, 200f, len = 60f), dark = true, stray = true)
            withCrew(WorldParts(black + stray)) { assertEquals(black.map { c -> c.read.raw }.toSet(), read(it).map { r -> r.raw }.toSet()) }
            val white = WorldParts(scene.filter { !it.dark })
            withCrew(white) { read(it) }
            assertFalse("${white.asked}", white.asked.any { "뒤집힌 막대" in it })
        }
    }

    // 셋이 정말 같은 때에 읽는지: 서로를 기다리게 해서, 차례로 읽으면 만나지 못해요.
    @Test fun the_three_parts_are_read_at_the_same_time() {
        val meet = CyclicBarrier(3)
        val met = java.util.Collections.synchronizedList(ArrayList<String>())
        withCrew(WorldParts(scene.filter { !it.dark }) { what ->
            try {
                meet.await(10, TimeUnit.SECONDS)
                met += what
            } catch (e: TimeoutException) {
            } catch (e: BrokenBarrierException) {
            }
        }) { it.read(TestFrame(), 0) }
        assertEquals(setOf("막대", "네모", "뒤집힌 네모"), met.toSet())
    }

    @Test fun a_part_that_fails_does_not_lose_the_others() {
        for (broken in listOf("막대", "네모", "뒤집힌 네모")) {
            withCrew(WorldParts(scene) { if (it == broken) throw IllegalStateException("가짜 실패") }) { engine ->
                val got = engine.read(TestFrame(), 0).map { it.raw }.toSet()
                val lost = scene.filter { (if (!it.square) "막대" else if (it.dark) "뒤집힌 네모" else "네모") == broken }.map { it.read.raw }.toSet()
                assertEquals(broken, scene.map { it.read.raw }.toSet() - lost, got)
            }
        }
        withCrew(WorldParts(scene) { throw IllegalStateException("모두 실패") }) { engine ->
            try {
                engine.read(TestFrame(), 0)
                fail("모두 실패하면 알려야 해요")
            } catch (e: IllegalStateException) {
                assertEquals("모두 실패", e.message)
            }
        }
    }

    // 큰 사진을 같이 읽다 메모리가 모자라면: 혼자 차례로 한 번 더. 그래도 모자라면 부른 쪽(사진 읽기)이 줄여서 다시 하게 알려요.
    @Test fun running_out_of_memory_together_is_tried_once_more_alone() {
        val picture = Luma(640, 480, ByteArray(640 * 480) { 230.toByte() })
        val parts = WorldParts(scene) { if (it == "조각 뒤집힌 네모 1배") throw OutOfMemoryError("가짜") }
        withCrew(parts) { assertEquals(scene.map { c -> c.read.raw }.sorted(), it.read(picture).map { r -> r.raw }.sorted()) }
        assertEquals("조각 네모 둘 다 1배", parts.asked.last())
        for (crew in listOf(ScanCrew(), null)) {
            val engine = SplitEngine(WorldParts(scene) { throw OutOfMemoryError("가짜") }, crew)
            try {
                engine.read(picture)
                fail("메모리가 모자라다고 알려야 해요")
            } catch (e: OutOfMemoryError) {
                assertEquals("가짜", e.message)
            } finally {
                engine.close()
            }
        }
        assertTrue(crewGone())
    }

    // 돕는 스레드가 다른 일에 묶여 오지 못해도(또는 이미 닫혔어도) 기다리는 스레드가 직접 해서 멈추지 않아요.
    @Test(timeout = 30_000) fun a_crew_that_never_comes_does_not_stop_the_reading() {
        val crew = ScanCrew()
        val gate = CountDownLatch(1)
        repeat(ScanCrew.SIZE) { crew.give(Errand("묶인 일") { gate.await(); emptyList() }) }
        val busy = SplitEngine(WorldParts(scene), crew)
        assertEquals(scene.size, busy.read(TestFrame(), 0).size)
        gate.countDown()
        busy.close()
        assertEquals("닫힌 뒤에도", scene.size, busy.read(TestFrame(), 0).size)
        assertTrue(crewGone())
    }

    // 화면이 닫히며 스레드를 멈추라는 신호(사진 읽기의 shutdownNow)가 와도, 엔진이 영상을 다 볼 때까지 기다려요. 신호는 그대로 남겨 둬요.
    @Test(timeout = 30_000) fun an_interrupt_does_not_leave_a_reading_behind() {
        val begun = CountDownLatch(1)
        val gate = CountDownLatch(1)
        val frame = TestFrame()
        // 막대는 돕는 스레드가 네모를 시작한 뒤에 끝나요(기계가 바쁘면 늦게 와서, 기다리는 스레드가 직접 해 버려요)
        val engine = SplitEngine(WorldParts(scene) { if (it == "네모") { begun.countDown(); gate.hold() } else if (it == "막대") begun.hold() }, ScanCrew())
        val got = AtomicReference<List<RawRead>>()
        val flag = AtomicReference<Boolean>()
        val reader = Thread { got.set(engine.read(frame, 0)); flag.set(Thread.interrupted()) }
        reader.start()
        reader.interrupt()
        reader.join(300)
        assertTrue("네모가 끝나지 않았으면 돌아오지 않아요", reader.isAlive)
        gate.countDown()
        reader.join()
        assertEquals(scene.size, got.get().size)
        assertEquals(true, flag.get())
        engine.close()
        assertTrue(crewGone())
    }

    // 시작한 읽기는 끝까지 기다리고, 시작하지 않은 읽기는 하지 않아요.
    @Test(timeout = 30_000) fun release_waits_for_what_has_started_and_drops_the_rest() {
        val parts = WorldParts(scene)
        val alone = SplitEngine(parts, null).rest(TestFrame(), 0)
        assertFalse(alone.shared)
        alone.release()
        alone.release()
        assertEquals(emptyList<String>(), parts.asked)
        assertEquals("이미 그만둔 것은 다시 하지 않아요", emptyList<RawRead>(), joinReads(alone.parts()))

        val gate = CountDownLatch(1)
        val begun = CountDownLatch(1)
        val done = java.util.concurrent.atomic.AtomicBoolean(false)
        val engine = SplitEngine(WorldParts(scene) { if (it == "네모") { begun.countDown(); gate.await(); done.set(true) } }, ScanCrew())
        val rest = engine.rest(TestFrame(), 0)
        assertTrue(rest.shared)
        begun.await()
        Thread { Thread.sleep(200); gate.countDown() }.start()
        rest.release()
        assertTrue(done.get())
        engine.close()
        assertTrue(crewGone())
    }

    // 메모리가 모자라면 스레드를 만들 때 OutOfMemoryError가 나요. 그때 그냥 나가 버리면 먼저 시작한 읽기가 남은 채로 영상을 닫게 돼요. 못 맡긴 것은 직접 해요.
    @Test(timeout = 30_000) fun a_thread_that_cannot_be_made_does_not_stop_the_reading() {
        for (possible in 0..1) {
            val made = AtomicInteger()
            val engine = SplitEngine(WorldParts(scene), ScanCrew { if (made.getAndIncrement() < possible) Thread(it, ScanCrew.THREAD_NAME) else throw OutOfMemoryError() })
            repeat(2) { assertEquals("$possible", scene.map { it.read.raw }.toSet(), engine.read(TestFrame(), 0).map { it.raw }.toSet()) }
            engine.close()
            assertTrue(crewGone())
        }
    }

    @Test fun an_idle_crew_goes_away_by_itself() {
        val engine = SplitEngine(WorldParts(scene), ScanCrew())
        engine.read(TestFrame(), 0)
        assertTrue("화면을 떠나 있는 동안 스레드가 남지 않아요", crewGone((ScanCrew.IDLE_SECONDS + 10) * 1000))
        assertEquals("다시 오면 또 읽어요", scene.size, engine.read(TestFrame(), 0).size)
        engine.close()
        assertTrue(crewGone())
    }

    @Test fun small_or_old_phones_read_alone() {
        assertTrue(ScanCrew.fits(cores = 4, roomy = true))
        assertTrue(ScanCrew.fits(cores = 8, roomy = true))
        assertFalse(ScanCrew.fits(cores = 3, roomy = true))
        assertFalse(ScanCrew.fits(cores = 8, roomy = false))
    }

    @Test fun a_flipped_frame_keeps_its_shape_and_leaves_the_original_alone() {
        val n = 70_001 // 한 번에 옮기는 크기로 나누어떨어지지 않게
        val src = ByteBuffer.allocateDirect(n).also { b -> for (i in 0 until n) b.put(i, i.toByte()) }
        src.position(3)
        val out = flipped(src, null)
        assertEquals("원래 것의 읽는 자리는 그대로", 3, src.position())
        assertTrue("엔진은 직접 버퍼만 받아요", out.isDirect)
        assertEquals(n, out.remaining())
        for (i in 0 until n) assertEquals(255 - (i and 0xFF), out.get(i).toInt() and 0xFF)
        assertSame("같은 크기면 다시 써요", out, flipped(src, out))
        assertEquals(n * 2, flipped(ByteBuffer.allocateDirect(n * 2), out).remaining())
        val frame = TestFrame(64, 48)
        val turned = FlippedFrame(frame, flipped(frame.planes[0].buffer, null))
        assertEquals(listOf(64, 48, 35, 0), listOf(turned.width, turned.height, turned.format, turned.imageInfo.rotationDegrees))
        assertEquals(64, turned.planes[0].rowStride)
        turned.close()
        assertEquals("닫는 것은 부른 쪽이 해요", 0, frame.closed.get())
        assertNull(turned.image)
    }
}
