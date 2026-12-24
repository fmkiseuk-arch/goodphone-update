package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Random
import java.util.concurrent.CountDownLatch
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 영상 한 장을 읽는 차례: 막대부터, 네모 코드와 뒤집힌 색은 같이, 번호가 없으면 가이드 네모를 키워서.
 * 빨라져도 번호와 상품 바코드를 잇는 규칙이 받는 것은 줄지 않아야 해요. 번호는 모두 가짜예요.
 */
class FrameReaderTest {
    private val spot = GuideSpot(0, 0, 640, 480)
    private var time = 1000L

    private fun crewed(parts: PartReader) = FrameReader(SplitEngine(parts, ScanCrew().also { crews += it }), clock = { time })
    private fun alone(parts: PartReader) = FrameReader(SplitEngine(parts, null), clock = { time })
    private val crews = ArrayList<ScanCrew>()

    @org.junit.After fun noThreadsLeft() {
        crews.forEach { it.close() }
        assertTrue("돕는 스레드가 남지 않아요", crewGone())
    }

    private fun FrameReader.frame(at: GuideSpot? = spot): List<RawRead> = read(TestFrame(), 7, at).also { release() }
    private fun List<RawRead>.raws() = map { it.raw }.toSet()

    private fun iphone(needs: Int = 1) = listOf(Code(labelBar(FakeLabel.IPHONE_A, "CODE_128", 250f, 300f), needs = needs), Code(labelBar(FakeLabel.UPC_A, "UPC_A", 420f, 280f, len = 90f), needs = needs))
    private val qr = Code(labelBar("https://example.com", "QR_CODE", 100f, 400f, len = 40f))
    private fun galaxy(needs: Int = 1, dark: Boolean = false) = listOf(
        Code(labelBar(FakeLabel.A17, "CODE_128", 200f, 100f), needs = needs, dark = dark),
        Code(labelBar(FakeLabel.DM, "DATA_MATRIX", 400f, 110f, len = 30f), needs = needs, dark = dark),
        Code(labelBar(FakeLabel.EAN_A, "EAN_13", 330f, 60f, len = 120f), needs = needs, dark = dark),
    )

    // 아이폰 라벨은 막대만으로 번호와 모델이 다 정해져요. 처음 보는 번호면 네모 코드를 기다리지 않고 바로 넘기고, 그다음 영상부터 다 읽어요.
    @Test fun a_new_iphone_number_comes_before_the_square_codes() {
        for (make in listOf(::crewed, ::alone)) {
            val parts = WorldParts(iphone() + qr)
            val reader = make(parts)
            assertEquals(iphone().map { it.read.raw }.toSet(), reader.frame().raws())
            assertEquals("막대만 읽고 바로", listOf("막대"), parts.asked.toList())
            assertEquals("다음 영상은 네모 코드까지", (iphone() + qr).map { it.read.raw }.toSet(), reader.frame().raws())
        }
    }

    // 멀어서 2배로 키워야 읽히는 아이폰 라벨: 네모 코드를 읽는 동안 키워 읽어서, 네모 코드가 끝나기 전에 번호가 나와요. 자리는 영상 좌표예요.
    @Test(timeout = 30_000) fun a_far_iphone_label_is_read_while_the_square_codes_are_still_being_read() {
        val begun = CountDownLatch(1)
        val gate = CountDownLatch(1)
        val squaresDone = AtomicBoolean(false)
        val parts = WorldParts(iphone(needs = 2)) {
            if (it == "네모") { begun.countDown(); gate.await(); squaresDone.set(true) } else if (it.startsWith("조각")) begun.await()
        }
        val reader = crewed(parts)
        val frame = TestFrame()
        val got = reader.read(frame, 7, spot)
        assertFalse("네모 코드는 아직 읽는 중이에요", squaresDone.get())
        val number = got.single { it.raw == FakeLabel.IPHONE_A }
        val want = iphone()[0].read
        assertEquals(want.box, number.box)
        assertEquals(want.axis, number.axis)
        assertEquals(7L, number.tMs)
        // 영상은 그 읽기가 끝난 뒤에만 닫을 수 있어요
        Thread { Thread.sleep(150); gate.countDown() }.start()
        reader.release()
        assertTrue(squaresDone.get())
    }

    // 갤럭시가 같이 보이면(번호든 상품 바코드든) 네모 코드까지 다 읽은 뒤에 넘겨요: 라벨이 눌려 보이는 만큼과 방향 모르는 번호를 네모 코드로 가려요.
    @Test fun a_frame_with_a_galaxy_label_always_has_its_square_codes() {
        val line = galaxy()[0]
        val square = galaxy()[1]
        val product = galaxy()[2]
        for (seen in listOf(listOf(line, square), listOf(product, square), listOf(line, product, square))) {
            for (make in listOf(::crewed, ::alone)) {
                val world = iphone() + seen
                assertEquals(world.map { it.read.raw }.toSet(), make(WorldParts(world)).frame().raws())
            }
        }
        // 네모 코드만 읽히는 갤럭시가 처음 보는 아이폰 옆에 있으면, 바로 다음 영상에서 나와요
        for (make in listOf(::crewed, ::alone)) {
            val reader = make(WorldParts(iphone() + square))
            assertFalse(FakeLabel.DM in reader.frame().raws())
            assertTrue(FakeLabel.DM in reader.frame().raws())
        }
    }

    // 키워야 읽히는 갤럭시 라벨도 줄 바코드만 나온 채로 넘기지 않아요. 키워 읽은 영상이면 그 영상의 네모 코드까지 봐요.
    @Test fun a_galaxy_number_found_by_enlarging_brings_its_square_code() {
        val parts = WorldParts(emptyList())
        val reader = crewed(parts)
        reader.frame() // 아무것도 없어서 네모 코드까지 보고, 쉬기 시작해요
        time += 10_000
        parts.world = galaxy(needs = 2)
        val got = reader.frame()
        assertEquals(galaxy().map { it.read.raw }.toSet(), got.raws())
        val square = got.single { it.format == "DATA_MATRIX" }
        assertEquals(galaxy()[1].read.box, square.box)
        // 아이폰이 키워야 읽혀도 마찬가지예요: 옆에 네모 코드만 읽히는 갤럭시가 있을 수 있어요
        parts.world = iphone(needs = 2) + galaxy(needs = 2)[1]
        reader.frame()
        assertTrue(FakeLabel.DM in reader.frame().raws())
    }

    // 네모 코드로만 읽히는 갤럭시(멀어서 줄이 가늘어요)가 처음 보인 영상: 키워 읽기는 오래 걸려서, 하는 중이었어도 네모 코드에서 번호가 나오면 거기서 그만둬요.
    @Test(timeout = 30_000) fun a_number_from_a_square_code_does_not_wait_for_the_enlarging() {
        fun idle() = crewThreads().let { all -> all.size == ScanCrew.SIZE && all.all { it.state == Thread.State.TIMED_WAITING } }
        for (step in listOf("조각 막대 1배", "조각 막대 2배")) {
            val begun = CountDownLatch(1)
            val parts = WorldParts(listOf(galaxy(needs = 3)[0], galaxy()[1])) {
                if (it == "네모" || it == "조각 네모 1배") begun.await() else if (it == step) { begun.countDown(); while (!idle()) Thread.sleep(1) }
            }
            assertEquals(setOf(FakeLabel.DM), crewed(parts).frame().raws())
            assertEquals("${parts.asked}", step, parts.asked.last { it.startsWith("조각 막대") })
            noThreadsLeft()
        }
    }

    // 더 멀어서 네모 코드도 키워야 읽히는 갤럭시: 번호가 나오는 동안에는 쉬지 않아요(영상마다 음영이 보여요).
    @Test fun a_number_from_an_enlarged_square_code_comes_in_every_frame() {
        for (make in listOf(::crewed, ::alone)) {
            val reader = make(WorldParts(listOf(galaxy(needs = 2)[1])))
            repeat(3) { assertEquals(listOf(FakeLabel.DM), reader.frame().map { it.raw }) }
        }
    }

    // 영상 전체에서도 키운 그림에서도 안 읽히고, 가이드 네모를 자른 그대로 크기에서만 읽히는 네모 코드가 있어요(지어낸 먼 갤럭시 라벨 열에 둘).
    // 예전 차례처럼 그것도 읽어요. 번호가 나오면 더 키울 것이 없어요.
    @Test(timeout = 30_000) fun a_square_code_only_the_plain_crop_shows_is_read_too() {
        val square = galaxy()[1].read
        for (make in listOf(::crewed, ::alone)) {
            val parts = WorldParts(listOf(Code(square, tight = true)))
            val reader = make(parts)
            repeat(2) {
                val got = reader.frame().single()
                assertEquals(square.raw, got.raw)
                assertEquals("자리는 영상 좌표예요", square.box, got.box)
            }
            assertFalse("${parts.asked}", parts.asked.any { it.startsWith("조각 네모") && it.endsWith("2배") })
            if (make == ::alone) assertFalse("혼자 읽는 폰은 키우기 전에 알아요: ${parts.asked}", parts.asked.any { it.endsWith("2배") })
        }
        // 키운 막대에서 먼저 번호가 나왔으면 네모 코드는 두 크기에서 다 봐요(그 영상에 보이는 것이 다 있어야 해요)
        val enlarged = CountDownLatch(1)
        val world = galaxy(needs = 2) + Code(labelBar(FakeLabel.galaxy("RFC4445556"), "DATA_MATRIX", 560f, 200f, len = 30f), tight = true)
        val parts = WorldParts(world) { if (it == "조각 네모 1배") enlarged.await() else if (it == "조각 막대 2배") enlarged.countDown() }
        assertEquals(world.map { it.read.raw }.toSet(), crewed(parts).frame().raws())
    }

    // 같은 바코드를 영상 전체에서도, 키운 그림에서도, 손본 그림에서도 읽지만 한 번만 넘겨요.
    @Test fun a_barcode_read_from_several_pictures_is_passed_once() {
        for (make in listOf(::crewed, ::alone)) {
            val whole = make(WorldParts(listOf(iphone(needs = 2)[0], iphone()[1])))
            repeat(2) { assertEquals(listOf(FakeLabel.IPHONE_A, FakeLabel.UPC_A).sorted(), whole.frame().map { it.raw }.sorted()) }
            val crisp = make(WorldParts(listOf(Code(iphone()[0].read, needs = 2, faint = true), iphone(needs = 2)[1])))
            repeat(2) { assertEquals(listOf(FakeLabel.IPHONE_A, FakeLabel.UPC_A).sorted(), crisp.frame().map { it.raw }.sorted()) }
        }
    }

    // 번호가 네모 코드에서 나오는 라벨은(멀리 있는 갤럭시) 예전처럼 키워 읽지 않아요. 그 줄 바코드는 [LineRescue]가 제자리만 다시 읽어요.
    @Test fun a_number_from_a_square_code_needs_no_enlarging() {
        val parts = WorldParts(listOf(galaxy(needs = 2)[0], galaxy()[1]))
        val reader = crewed(parts)
        assertEquals(setOf(FakeLabel.DM), reader.frame().raws())
        parts.asked.clear()
        assertEquals(setOf(FakeLabel.DM), reader.frame().raws())
        assertFalse("${parts.asked}", parts.asked.any { it.startsWith("조각") })
        parts.world = iphone(needs = 2) // 그 라벨을 치우면 다시 키워 읽어요
        assertTrue(FakeLabel.IPHONE_A in reader.frame().raws())
        assertTrue(FakeLabel.IPHONE_A in reader.frame().raws())
    }

    // 키워 읽기는 오래 걸려서, 번호가 없으면 걸린 만큼 쉬어요. 쉬는 동안의 영상은 영상 전체만 봐서 빨리 지나가요(옮겨 간 박스가 금방 읽혀요).
    @Test fun the_heavy_part_rests_only_as_long_as_it_took() {
        fun plain(part: String) = part.startsWith("조각 네모") && part.endsWith("1배")
        val parts = WorldParts(emptyList()) { if (it.startsWith("조각 네모") && !plain(it)) time += 150 else if (it.startsWith("조각 막대")) time += 25 }
        fun asked(reader: FrameReader): List<String> {
            parts.asked.clear()
            reader.frame()
            return parts.asked.filter { it.startsWith("조각") && "뒤집힌" !in it && !plain(it) }
        }
        for ((make, squares) in listOf(::crewed to "조각 네모 2배", ::alone to "조각 네모 둘 다 2배")) {
            val all = listOf("조각 막대 1배", "조각 막대 2배", "조각 또렷한 막대 2배", squares)
            val reader = make(parts)
            assertEquals(all, asked(reader))
            time += 150 // 200ms 걸렸으니 200ms 쉬어요
            assertEquals(emptyList<String>(), asked(reader))
            time += 50
            assertEquals(all, asked(reader))
            time += 1000
        }
        // 금방 끝났어도 잠깐은 쉬어요
        val quick = WorldParts(emptyList())
        val reader = crewed(quick)
        reader.frame()
        quick.asked.clear()
        time += FrameReader.MIN_REST_MS - 1
        reader.frame()
        assertFalse(quick.asked.any { it.startsWith("조각 네모") })
        time += 1
        reader.frame()
        assertTrue(quick.asked.any { it.startsWith("조각 네모") })
        // 네모 코드를 기다리는 동안에 한 몫은 공짜라 빼고 쉬어요. 다 안 쉬어도 돼서 키워야 읽히는 라벨이 더 자주 읽혀요
        val slow = WorldParts(emptyList()) { if (it == "네모") Thread.sleep(300) else if (it == "조각 막대 1배") time += 1400 }
        val waiting = crewed(slow)
        waiting.frame()
        slow.asked.clear()
        time += 500
        waiting.frame()
        assertFalse("${slow.asked}", slow.asked.any { it.startsWith("조각") })
        time += 600 // 1400ms 가운데 300ms는 네모 코드를 기다리던 시간이라 1100ms만 쉬어요
        waiting.frame()
        assertTrue("${slow.asked}", slow.asked.any { it.startsWith("조각") })
    }

    // 번진 막대(조금 흐린 영상, 아주 가는 막대): 키워도 안 읽히면 또렷하게 해서 한 번 더. 막대를 가로지르는 쪽으로만 또렷하게 해야 해서 누워서 온 영상은 위아래를 봐요.
    @Test fun faint_bars_are_read_after_sharpening_across_the_bars() {
        val faint = iphone().map { Code(it.read, needs = 2, faint = true) }
        val parts = WorldParts(faint)
        val reader = crewed(parts)
        val got = reader.frame()
        assertEquals("번호는 바로", setOf(FakeLabel.IPHONE_A), got.raws())
        assertEquals(faint[0].read.box, got.single().box)
        assertEquals(listOf("조각 막대 1배", "조각 막대 2배", "조각 또렷한 막대 2배"), parts.asked.filter { it.startsWith("조각") && "막대" in it })
        for (rotation in listOf(90, 270)) {
            val turned = WorldParts(faint)
            crewed(turned).also { it.read(TestFrame(rotation = rotation), 7, spot) }.release()
            assertTrue("$rotation ${turned.asked}", "조각 또렷한 막대 2배" in turned.asked)
        }
        // 상품 바코드는 틀리게 나온 값일 수 있어서(검사 숫자가 하나뿐이에요) 다음 영상에서도 같은 값이 나올 때부터 넘겨요. 두 줄에만 나온 헛값은 늘 안 받아요
        val upc = faint[1].read.raw
        val stray = Code(labelBar(FakeLabel.EAN_B, "EAN_13", 300f, 200f, len = 60f), needs = 2, faint = true, stray = true)
        parts.world = listOf(faint[0], stray, Code(labelBar(FakeLabel.UPC_B, "UPC_A", 300f, 230f, len = 60f), needs = 2, faint = true))
        assertEquals("한 번만 나온 다른 값", setOf(FakeLabel.IPHONE_A), reader.frame().raws())
        parts.world = faint + stray
        assertEquals("앞에서도 나온 값", setOf(FakeLabel.IPHONE_A, upc), reader.frame().raws())
        // 한참 전에 한 번 나온 값은 잊어요(다른 박스를 비추다가 우연히 또 나온 틀린 값일 수 있어요)
        val old = crewed(WorldParts(faint))
        old.frame()
        time += FrameReader.AGAIN_MS
        assertEquals("오래된 값", setOf(FakeLabel.IPHONE_A), old.frame().raws())
        time += FrameReader.AGAIN_MS - 1
        assertEquals("방금 나온 값", setOf(FakeLabel.IPHONE_A, upc), old.frame().raws())
        // 같은 모델의 박스 둘이 한 그림에 보여서 같은 값이 두 번 나와도, 영상 하나에서 본 것이에요
        val twins = crewed(WorldParts(faint + Code(labelBar(upc, "UPC_A", 420f, 180f, len = 90f), needs = 2, faint = true)))
        assertEquals("한 영상에 두 번", listOf(FakeLabel.IPHONE_A), twins.frame().map { it.raw })
        assertEquals("다음 영상", listOf(FakeLabel.IPHONE_A, upc, upc).sorted(), twins.frame().map { it.raw }.sorted())
        // 이미 번호가 나왔으면 더 하지 않아요
        val clear = WorldParts(iphone(needs = 2))
        crewed(clear).frame()
        assertFalse("${clear.asked}", clear.asked.any { "또렷한" in it })
    }

    // 번진 막대에서는 맞는 번호와 틀린 번호가 같이 나오기도 해요. 둘 다 넘기면 한 대가 두 대로 들어가요.
    @Test fun blurred_bars_never_become_two_phones() {
        val right = iphone(needs = 2)[0].read
        fun seen(raw: String, faint: Boolean) = Code(labelBar(raw, "CODE_128", 250f, 306f), needs = 2, faint = faint)
        for (make in listOf(::crewed, ::alone)) for (faint in listOf(false, true)) {
            val parts = WorldParts(listOf(Code(right, needs = 2, faint = faint), seen("SQW3Rt5YU8P", faint), seen("SQW3RT5yU8R", faint)))
            val reader = make(parts)
            assertEquals("소문자가 섞인 것은 번호가 아니에요", listOf(FakeLabel.IPHONE_A), reader.frame().map { it.raw })
            time += 10_000
            parts.world = listOf(Code(right, needs = 2, faint = faint), seen("SQW3RT5YU8R", faint), Code(iphone()[1].read, needs = 2, faint = faint))
            assertEquals("어느 쪽인지 모르면 그 영상에서는 둘 다 넘기지 않아요", if (faint) emptySet() else setOf(FakeLabel.UPC_A), reader.frame().raws())
            time += 10_000
            parts.world = listOf(Code(right, needs = 2, faint = faint))
            assertEquals("또렷한 영상이 오면 바로", listOf(FakeLabel.IPHONE_A), reader.frame().map { it.raw })
            time += 10_000
        }
        // 영상 전체를 읽었을 때도 마찬가지예요. 옆 박스의 번호는 그대로 나와요
        val other = Code(labelBar(FakeLabel.IPHONE_B, "CODE_128", 250f, 100f))
        val twofold = listOf(Code(right), Code(labelBar("SQW3RT5YU8R", "CODE_128", 250f, 306f)))
        for (make in listOf(::crewed, ::alone)) {
            assertEquals(listOf(FakeLabel.IPHONE_B), make(WorldParts(twofold + other)).frame().map { it.raw })
            // 넘기지 않을 번호를 보고 "번호가 나왔으니 네모 코드는 안 봐도 된다"고 하면, 옆의 네모 코드로만 읽히는 갤럭시가 영상마다 빠져요
            val reader = make(WorldParts(twofold + galaxy()[1]))
            repeat(3) { assertEquals(listOf(FakeLabel.DM), reader.frame().map { it.raw }) }
        }
    }

    // 갤럭시 박스 하나가 뒤로 들어간 채 쌓여 있거나 이웃한 박스가 거꾸로 놓이면 두 박스의 번호 막대가 아주 가까워 보여요. 한 박스의 네모 코드가 가려졌어도 두 대가 다 나와야 해요.
    @Test fun two_galaxy_boxes_that_look_close_are_both_read() {
        for ((away, facing) in listOf(0.155f to 0f, 0.196f to 180f)) for (make in listOf(::crewed, ::alone)) for (needs in 1..2) {
            val world = galaxy(needs) + Code(labelPlaced(FakeLabel.A17B, "CODE_128", galaxy()[0].read, 0f, away, 1f, deg = facing), needs = needs)
            val reader = make(WorldParts(world))
            repeat(2) { assertEquals("$away $needs", world.map { it.read.raw }.toSet(), reader.frame().raws()); time += 10_000 }
        }
    }

    // 검은 라벨이 네모 안에 있으면 뒤집은 그림에서 흰 막대도 봐요. 흰 라벨이면 하지 않아요.
    @Test fun white_bars_in_the_guide_are_read_from_the_flipped_picture() {
        val black = listOf(Code(labelBar(FakeLabel.S947, "CODE_128", 200f, 100f), dark = true, needs = 2))
        for (make in listOf(::crewed, ::alone)) {
            val parts = WorldParts(black)
            val reader = make(parts)
            assertEquals(setOf(FakeLabel.S947), reader.read(TestFrame(ground = true), 7, spot).also { reader.release() }.raws())
            val white = WorldParts(black)
            assertEquals(emptyList<RawRead>(), make(white).frame())
            assertFalse("${white.asked}", white.asked.any { it.startsWith("조각 뒤집힌 막대") })
        }
    }

    @Test fun no_guide_means_no_enlarging() {
        val parts = WorldParts(iphone(needs = 2))
        assertEquals(emptyList<RawRead>(), crewed(parts).frame(at = null))
        assertFalse(parts.asked.any { it.startsWith("조각") })
    }

    // ②가 실패해도 ①에서 읽은 것은 그대로 쓰고, 1초 쉬었다가 다시 해 봐요.
    @Test fun a_failed_enlarging_keeps_what_was_read() {
        for (make in listOf(::crewed, ::alone)) {
            var broken = true
            val parts = WorldParts(listOf(qr) + iphone(needs = 2)) { if (broken && it == "조각 막대 2배") throw OutOfMemoryError("가짜") }
            val reader = make(parts)
            assertEquals(setOf(qr.read.raw), reader.frame().raws())
            assertTrue(reader.note, reader.note.contains("세워 읽기 실패(OutOfMemoryError)"))
            broken = false
            parts.asked.clear()
            time += 999
            reader.frame()
            assertFalse(parts.asked.any { it.startsWith("조각") })
            time += 1
            assertTrue(FakeLabel.IPHONE_A in reader.frame().raws())
        }
    }

    @Test fun one_broken_part_does_not_lose_the_frame() {
        assertEquals(setOf(FakeLabel.DM), crewed(WorldParts(galaxy()) { if (it.endsWith("막대")) throw IllegalStateException("가짜") }).frame(at = null).raws())
        assertEquals(setOf(FakeLabel.A17, FakeLabel.EAN_A), crewed(WorldParts(galaxy()) { if (it == "네모") throw IllegalStateException("가짜") }).frame(at = null).raws())
    }

    // 예전 차례(영상 전체를 한꺼번에 → 번호가 없으면 조각을 그대로 · 2배로 한꺼번에)로 읽히던 것은 모두 읽혀요.
    // 첫 영상에 네모 코드가 빠지는 것은 아이폰만 보일 때뿐이고, 그것도 바로 다음 영상에는 있어요.
    @Test fun nothing_that_used_to_be_read_is_lost() {
        val random = Random(11)
        val all = iphone() + qr + galaxy() + Code(labelBar(FakeLabel.galaxy("RFC4445556"), "DATA_MATRIX", 560f, 200f, len = 30f)) + Code(labelBar(FakeLabel.A17B, "CODE_128", 200f, 420f))
        repeat(400) {
            val world = all.filter { random.nextInt(3) > 0 }.map {
                val needs = 1 + random.nextInt(3)
                Code(it.read, dark = it.square && random.nextInt(4) == 0, needs = needs, tight = it.square && needs == 1 && random.nextInt(3) == 0)
            }
            val once = world.filter { it.needs == 1 && !it.tight }.map { it.read }
            val crop = world.filter { it.needs == 1 }.map { it.read }
            val before = if (hasPhoneNumber(once)) once else if (hasPhoneNumber(crop)) crop else world.filter { it.needs <= 2 }.map { it.read }
            val used = before.raws()
            for (make in listOf(::crewed, ::alone)) {
                val reader = make(WorldParts(world))
                val first = reader.frame()
                val missing = before.filter { it.raw !in first.raws() }
                assertTrue("$missing", missing.all { it.format == "DATA_MATRIX" || it.format == "QR_CODE" })
                if (missing.isNotEmpty()) assertTrue("갤럭시가 보이면 빠지지 않아요", first.none { phoneNumberOf(it.raw, it.format)?.first == "갤럭시" || it.raw == FakeLabel.EAN_A })
                time += 10_000
                val second = reader.frame()
                assertTrue("${used - second.raws()}", second.raws().containsAll(used))
                assertTrue("지어낸 것이 없어요", world.map { it.read.raw }.toSet().containsAll(second.raws()))
                for (r in second) assertEquals(world.first { it.read.raw == r.raw && it.read.format == r.format }.read.box, r.box)
                time += 10_000
                crews.forEach { it.close() }
                crews.clear()
            }
        }
    }

    @Test fun the_test_line_says_how_long_each_part_took() {
        val parts = WorldParts(galaxy()) { time += 10 }
        val reader = crewed(parts)
        reader.frame()
        assertTrue(reader.note, Regex("""읽기 \d+ms\(막대 \d+ · 네모 \d+ · 뒤집힌 색 \d+\)""").matches(reader.note))
        parts.world = emptyList()
        reader.frame()
        assertTrue(reader.note, Regex("""읽기 \d+ms\(막대 \d+ · 네모 \d+ · 뒤집힌 색 \d+\) · 세워 읽기 \d+ms\(그대로·2배·또렷하게·네모 \d+·가짜\)""").matches(reader.note))
    }
}
