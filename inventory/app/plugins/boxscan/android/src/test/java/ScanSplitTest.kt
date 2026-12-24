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

    // 번진 막대는 글자 몇이 소문자로 읽히기도 해요. 라벨의 번호는 늘 대문자인데 번호 규칙은 소문자도 대문자로 봐서(손으로 친 번호, PC 찍개), 여기서
    // 버리지 않으면 세상에 없는 번호가 한 대로 들어가요. 번호가 아닌 값은 그대로예요.
    @Test fun a_number_with_small_letters_is_a_misread() {
        val ghost = "SQW3rT5YU8P"
        assertEquals("번호 규칙은 소문자도 번호로 봐요", FakeLabel.IPHONE_A.substring(1), phoneNumberOf(ghost, "CODE_128")?.second)
        val note = Code(labelBar("gp-note7", "CODE_128", 300f, 440f, len = 80f))
        val world = scene + note + Code(labelBar(ghost, "CODE_128", 250f, 330f)) + Code(labelBar(ghost, "CODE_128", 250f, 200f), dark = true) +
            Code(labelBar("sma175aa" + FakeLabel.A17.substring(8), "CODE_128", 250f, 160f))
        val want = (scene + note).map { it.read.raw }.sorted()
        val picture = Luma(640, 480, ByteArray(640 * 480) { 230.toByte() })
        for (read in listOf<(SplitEngine) -> List<RawRead>>({ it.read(TestFrame(), 0) }, { it.read(picture) })) {
            withCrew(WorldParts(world)) { assertEquals(want, read(it).map { r -> r.raw }.sorted()) }
            assertEquals(want, read(SplitEngine(WorldParts(world), null)).map { it.raw }.sorted())
        }
        for (sure in listOf(true, false)) assertFalse(ghost in SplitEngine(WorldParts(world), null).bars(picture, sure).map { it.raw })
    }

    private val turns = listOf(0f, 3f, 8f, 90f, 183f, 270f)

    /** 라벨 전체를 [deg]도 돌린 것. */
    private fun List<RawRead>.turned(deg: Float): List<RawRead> {
        val rad = Math.toRadians(deg.toDouble())
        val (c, s) = Pair(kotlin.math.cos(rad).toFloat(), kotlin.math.sin(rad).toFloat())
        return map { r -> r.moved { x, y -> Pair(1000f + (x - 500f) * c - (y - 600f) * s, 1000f + (x - 500f) * s + (y - 600f) * c) } }
    }

    // 막대 하나가 줄마다 다르게 읽히면 어느 번호가 맞는지 몰라요. 둘 다 받으면 한 대가 두 대로 들어가서, 그 자리의 번호는 모두 빼요.
    @Test fun two_numbers_from_the_same_bars_are_both_dropped() {
        val wrong = "SQW3RT5YU8R"
        val upc = labelBar(FakeLabel.UPC_A, "UPC_A", 900f, 540f, len = 230f)
        val right = labelBar(FakeLabel.IPHONE_A, "CODE_128", 500f, 600f, len = 250f)
        for (deg in turns) {
            // 같은 줄, 같은 막대의 위아래 다른 줄, 옆에서 비스듬히(45도) 봐서 길이가 눌린 막대의 위아래 끝. 끝이 조금 다르게 재져도 같은 막대예요
            for ((dx, dy, len) in listOf(Triple(0f, 0f, 250f), Triple(3f, 14f, 246f), Triple(-6f, -14f, 256f), Triple(0f, 22f, 250f))) {
                val seen = listOf(right, upc, labelBar(wrong, "CODE_128", 500f + dx, 600f + dy, len = len)).turned(deg)
                assertEquals("${deg}도 $dx,$dy", listOf(FakeLabel.UPC_A), withoutClashes(seen).map { it.raw })
            }
            // 쌓은 박스, 옆 박스, 엇갈려 놓은 박스는 다른 막대예요
            for ((dx, dy) in listOf(0f to 65f, 12f to -65f, 300f to 0f, -300f to 5f, 180f to 20f)) {
                val seen = listOf(right, labelBar(FakeLabel.IPHONE_B, "CODE_128", 500f + dx, 600f + dy, len = 250f)).turned(deg)
                assertEquals("${deg}도 $dx,$dy", seen, withoutClashes(seen))
            }
            // 한 라벨에서 같은 번호가 여러 번 나온 것은 그대로예요
            val twice = iphoneLabel().let { it + it[0].copy(box = it[0].box) + labelBar(FakeLabel.IPHONE_A, "CODE_128", 500f, 608f) }.turned(deg)
            assertEquals(twice, withoutClashes(twice))
        }
        // 세 번 읽혀서 둘은 맞고 하나만 달라도, 그 자리의 것은 모두 빼요
        assertEquals(emptyList<RawRead>(), withoutClashes(listOf(right, labelBar(wrong, "CODE_128", 500f, 612f, len = 250f), labelBar(FakeLabel.IPHONE_A, "CODE_128", 500f, 588f, len = 250f))))
    }

    // 번호 바코드를 줄줄이 찍은 종이나 화면은 줄 사이가 좁아도 저마다 다른 폰이에요.
    @Test fun numbers_printed_in_a_tight_list_are_all_kept() {
        for (deg in turns) for (gap in listOf(0.12f, 0.16f, 0.19f)) for (make in listOf<(Int) -> String>({ "SGPTEST000$it" }, { FakeLabel.galaxy("SMA175AA111222$it") })) {
            val list = (0 until 8).map { labelBar(make(it), "CODE_128", 500f, 600f + it * gap * 250f, len = 250f) }.turned(deg)
            assertEquals("${deg}도 줄 사이 $gap", list, withoutClashes(list))
        }
    }

    // 갤럭시 박스 하나가 뒤로 들어간 채 쌓인 것을 위에서 비스듬히 보거나, 이웃한 박스가 거꾸로 놓이면 두 박스의 번호 막대가 아주 가까워 보여요. 갤럭시 번호는 끝에
    // 검사 글자가 있어서 틀리게 읽힌 값이 번호가 되지 않으니, 번호가 다르면 아무리 가까워도 다른 박스예요. 버리면 그 폰이 말없이 빠지고, 모델을 이을 막대도 없어져요.
    @Test fun galaxy_numbers_are_kept_however_close_two_boxes_look() {
        val front = galaxyLabel()
        for (deg in turns) for ((away, facing) in listOf(0.07f to 0f, 0.155f to 0f, 0.18f to 0f, 0.196f to 180f, -0.196f to 180f)) {
            val back = labelPlaced(FakeLabel.A17B, "CODE_128", front[0], 0f, away, 1f, deg = facing)
            val seen = (front + back + labelPlaced(FakeLabel.DM, "DATA_MATRIX", front[0], 0.61f, -0.04f, 0.083f)).turned(deg)
            assertEquals("${deg}도 $away $facing", seen, withoutClashes(seen))
        }
    }

    // 두 답에 같은 바코드가 있으면 한 번만 넣어요. 한 답 안의 것은 그대로예요(갤럭시 라벨에는 값이 같은 줄 바코드가 둘이에요).
    @Test fun the_same_barcode_in_two_answers_is_kept_once() {
        val upper = labelBar(FakeLabel.A17, "CODE_128", 200f, 100f)
        val lower = labelBar(FakeLabel.A17, "CODE_128", 200f, 104f)
        val far = labelBar(FakeLabel.A17, "CODE_128", 200f, 300f)
        val again = labelBar(FakeLabel.A17, "CODE_128", 201f, 101f)
        assertEquals(listOf(upper, lower, far), joinReads(listOf(Result.success(listOf(upper, lower)), Result.success(listOf(again, far)))))
    }

    // 몫을 다 합치면 예전에 한꺼번에 읽던 여섯 가지예요. 뒤집힌 색은 '둘 다'만 엔진에 시키고, 손본 그림은 네 줄이 같아야 받아요.
    @Test fun the_parts_together_ask_the_engine_for_everything_it_used_to_read() {
        val six = setOf("CODE_128", "CODE_39", "EAN_13", "UPC_A", "DATA_MATRIX", "QR_CODE")
        assertEquals(six, (PartOptions.bars.formats + PartOptions.squares.formats).map(ScanJson::formatName).toSet())
        assertEquals(PartOptions.bars.formats, PartOptions.sure.formats)
        assertEquals(PartOptions.squares.formats, PartOptions.both.formats)
        val all = listOf(PartOptions.bars, PartOptions.sure, PartOptions.squares, PartOptions.both)
        assertEquals(listOf(false, false, false, true), all.map { it.tryInvert })
        assertEquals(listOf(2, 4, 2, 2), all.map { it.minLineCount })
        for (o in all) assertTrue("$o", o.tryHarder && o.tryRotate && o.tryDownscale && o.downscaleFactor == 3)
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
