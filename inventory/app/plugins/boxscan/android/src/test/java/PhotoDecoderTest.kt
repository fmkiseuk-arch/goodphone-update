package kr.goodphone.boxscan

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.exifinterface.media.ExifInterface
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** 사진 읽기([PhotoDecoder])도 한 장을 나눠서 같이 읽어요: 답은 혼자 읽은 것과 같고, 메모리가 모자라면 차례로 줄여 가요. 엔진은 가짜예요. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PhotoDecoderTest {
    private var world: List<Code>? = null
    private val label = listOf(
        Code(labelBar(FakeLabel.IPHONE_A, "CODE_128", 100f, 100f, len = 100f)),
        Code(labelBar(FakeLabel.EAN_A, "EAN_13", 60f, 140f, len = 60f), needs = 4),
        Code(labelBar(FakeLabel.galaxy("RFC4445556"), "DATA_MATRIX", 200f, 40f, len = 20f), dark = true),
    )

    @After fun restore() {
        PhotoDecoder.engineFactory = { ZxingEngine(ScanCrew.forPhone()) }
    }

    /** 세로 줄무늬 사진 파일(라벨이 있는 것처럼). 줄이거나 키워도 줄무늬가 남게 굵은 줄이에요. [sideways]면 누워서 찍힌 사진(EXIF 90도)이라 파일 속 줄도 누워 있어요. */
    private fun photo(w: Int, h: Int, sideways: Boolean = false): File {
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(230, 230, 230)) }
        val black = Paint().apply { color = Color.rgb(30, 30, 30) }
        Canvas(bmp).run {
            for (at in 16 until (if (sideways) h else w) step 32) {
                if (sideways) drawRect(0f, at.toFloat(), w.toFloat(), at + 16f, black) else drawRect(at.toFloat(), 0f, at + 16f, h.toFloat(), black)
            }
        }
        val file = File.createTempFile("photo", ".png").apply { deleteOnExit() }
        file.outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        if (sideways) ExifInterface(file.absolutePath).run {
            setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_ROTATE_90.toString())
            saveAttributes()
        }
        return file
    }

    /** 가짜 엔진은 그림의 폭으로 몇 배인지 알아요: 사진은 2배, 키우면 4배, 반으로 줄이면 1배. */
    private fun decode(file: File, spot: GuideSpot, crew: Boolean, during: (String) -> Unit = {}): Pair<PhotoResult, List<String>> {
        val parts = WorldParts(world ?: label, spot, during)
        PhotoDecoder.engineFactory = { SplitEngine(parts, if (crew) ScanCrew() else null) }
        return PhotoDecoder.decode(file) to parts.asked
    }

    private fun PhotoResult.values() = reads.map { it.raw }.toSet()

    private val spot = GuideSpot(0, 0, 320, 240)

    /** 덤으로 하는 읽기가 실패하는 모양: 앱의 메모리가 모자라거나, 엔진 안에서 모자라요(엔진의 오류는 이렇게 넘어와요). */
    private val failures = listOf(OutOfMemoryError(), RuntimeException("std::bad_alloc"))

    @Test fun a_shared_photo_gives_the_same_answer_and_leaves_no_thread() {
        val file = photo(640, 480)
        val (alone, _) = decode(file, spot, crew = false)
        val (shared, asked) = decode(file, spot, crew = true)
        assertEquals(label.map { it.read.raw }.toSet(), shared.values())
        assertEquals(alone.reads.sortedBy { it.raw }, shared.reads.sortedBy { it.raw })
        assertEquals(alone.steps, shared.steps)
        assertTrue("$asked", "조각 뒤집힌 네모 2배" in asked && "조각 뒤집힌 네모 4배" in asked)
        assertTrue("${crewThreads()}", crewGone())
    }

    // 셋이 같이 읽다 메모리가 모자라면 혼자 차례로 다시 하고, 그래도 모자라면 예전처럼 키우지 않고, 그래도 모자라면 반으로 줄여서 읽어요(오래된 폰).
    @Test fun short_memory_falls_back_step_by_step() {
        val file = photo(640, 480)
        val (alone, askedAlone) = decode(file, spot, crew = true) { if (it == "조각 뒤집힌 네모 4배") throw OutOfMemoryError() }
        assertEquals(label.map { it.read.raw }.toSet(), alone.values())
        assertTrue("$askedAlone", "조각 네모 둘 다 4배" in askedAlone)

        val (flat, _) = decode(file, spot, crew = true) { if (it.endsWith("4배")) throw OutOfMemoryError() }
        assertEquals(setOf(FakeLabel.IPHONE_A, label[2].read.raw), flat.values())
        assertEquals(listOf("그대로"), flat.steps)

        val (half, askedHalf) = decode(file, spot, crew = true) { if (it.endsWith("4배") || it.endsWith("2배")) throw OutOfMemoryError() }
        assertEquals(setOf(FakeLabel.IPHONE_A, label[2].read.raw), half.values())
        assertTrue("$askedHalf", askedHalf.any { it.endsWith("1배") })
        assertEquals("자리는 줄이기 전 사진 좌표예요", 2 * label[0].read.box.l, half.reads.single { it.raw == FakeLabel.IPHONE_A }.box.l, 0.01f)
        assertTrue(crewGone())
    }

    // 사진은 한 장뿐이에요: 나눠 읽던 한 몫이 실패하면 혼자 다시 읽고, 그래도 안 되면 못 읽었다고 알려요(그 몫의 번호가 말없이 빠지면 안 돼요).
    @Test fun a_part_that_fails_never_goes_missing_quietly() {
        val file = photo(640, 480)
        for (part in listOf("조각 막대 2배", "조각 네모 2배", "조각 뒤집힌 네모 4배")) {
            var left = 1
            val (got, asked) = decode(file, spot, crew = true) { if (it == part && left-- > 0) throw IllegalStateException("가짜") }
            assertEquals(part, label.map { it.read.raw }.toSet(), got.values())
            assertTrue("$asked", asked.any { it.startsWith("조각 네모 둘 다") })
        }
        for (crew in listOf(true, false)) for (part in listOf("막대", "네모")) {
            assertThrows(IllegalStateException::class.java) { decode(file, spot, crew) { if (part in it && "뒤집힌" !in it) throw IllegalStateException("가짜") } }
        }
        assertTrue(crewGone())
    }

    // 카톡으로 줄어든 사진의 번진 막대: 키운 그림을 또렷하게 해서 폰 번호만 한 번 더 봐요(사진은 한 장으로 모델을 정해서, 번진 상품 바코드는 받지 않아요).
    // 그 읽기가 안 돼도 앞에서 읽은 것은 그대로예요.
    @Test fun faint_bars_in_a_small_photo_are_read_after_sharpening() {
        val file = photo(640, 480)
        val seen = label.map { it.read.raw }.toSet()
        world = label + Code(labelBar(FakeLabel.IPHONE_B, "CODE_128", 200f, 200f, len = 100f), faint = true, needs = 4) +
            Code(labelBar("SGPTEST0001", "CODE_128", 200f, 140f, len = 60f), faint = true, needs = 4, stray = true) +
            Code(labelBar(FakeLabel.EAN_B, "EAN_13", 60f, 180f, len = 60f), faint = true, needs = 4)
        for (crew in listOf(true, false)) {
            val (got, _) = decode(file, spot, crew)
            assertEquals("두 줄에만 나온 헛값과 번진 상품 바코드는 받지 않아요", seen + FakeLabel.IPHONE_B, got.values())
            assertEquals(listOf("그대로", "2배", "또렷하게"), got.steps)
            assertEquals("같은 값은 한 번만 세요", got.reads.size, got.passes[0])
            for (failure in failures) assertEquals("$failure", seen, decode(file, spot, crew) { if ("또렷한" in it) throw failure }.first.values())
        }
    }

    // 누워서 찍힌 사진은 파일 속 막대도 누워 있어서, 위아래로 또렷하게 해야 번진 막대가 살아나요(옆으로 하면 그대로예요).
    @Test fun faint_bars_in_a_sideways_photo_are_sharpened_across_the_bars() {
        world = label + Code(labelBar(FakeLabel.IPHONE_B, "CODE_128", 200f, 200f, len = 100f), faint = true, needs = 4)
        val file = photo(640, 480, sideways = true)
        for (crew in listOf(true, false)) assertEquals(label.map { it.read.raw }.toSet() + FakeLabel.IPHONE_B, decode(file, spot, crew).first.values())
    }

    // 또렷하게 한 그림에서는 옆 박스처럼 아직 번호가 없는 자리의 것만 받아요: 이미 읽힌 막대가 다르게 나오면 틀린 값이고, 받으면 한 대가 두 대가 돼요.
    @Test fun sharpening_never_adds_a_second_number_to_the_same_bars() {
        val file = photo(640, 480)
        fun faint(raw: String, cy: Float, needs: Int = 4) = Code(labelBar(raw, "CODE_128", 100f, cy, len = 100f), faint = true, needs = needs)
        for (crew in listOf(true, false)) {
            world = label + faint("SQW3RT5YU8R", 100f) + faint("SQW3RT5YU8R", 106f) + faint(FakeLabel.IPHONE_B, 200f)
            assertEquals("이미 읽힌 자리", label.map { it.read.raw }.toSet() + FakeLabel.IPHONE_B, decode(file, spot, crew).first.values())
            world = label + faint(FakeLabel.IPHONE_B, 200f) + faint("SZX9CV2BN4N", 206f) + faint("SZX9cV2BN4N", 60f)
            assertEquals("또렷하게 한 그림끼리도 다르면 둘 다", label.map { it.read.raw }.toSet(), decode(file, spot, crew).first.values())
        }
    }

    // 갤럭시 박스 하나가 뒤로 들어간 채 쌓인 더미를 조금 기울여 찍은 사진: 두 박스의 번호 막대가 아주 가까워도 번호가 다르면 다른 박스예요(갤럭시 번호는 끝에 검사 글자가 있어요).
    @Test fun two_galaxy_boxes_that_look_close_are_both_read() {
        val file = photo(640, 480)
        for (deg in listOf(0f, 12f)) for ((away, facing) in listOf(0.155f to 0f, 0.196f to 180f)) {
            val front = labelBar(FakeLabel.A17, "CODE_128", 100f, 100f, len = 100f, deg = deg)
            val back = labelPlaced(FakeLabel.A17B, "CODE_128", front, 0f, away, 1f, deg = facing)
            for (crew in listOf(true, false)) for (faint in listOf(false, true)) {
                world = listOf(Code(front), Code(back, faint = faint, needs = if (faint) 4 else 1))
                val got = decode(file, spot, crew).first
                assertEquals("${deg}도 $away ${if (faint) "또렷하게 해야 읽힘" else ""}", setOf(FakeLabel.A17, FakeLabel.A17B), got.values())
                assertEquals("같은 값은 한 번만 세요", 2, got.passes[0])
            }
        }
    }

    // 크기를 달리해 읽은 답끼리 다를 때도 그 자리의 번호는 받지 않아요. 사진은 다시 찍으면 되지만, 없는 번호가 들어가면 재고 수가 틀려요.
    @Test fun a_photo_whose_looks_disagree_gives_no_number_for_that_place() {
        val twice = Code(labelBar("SQW3RT5YU8R", "CODE_128", 100f, 104f, len = 100f), needs = 4)
        for (crew in listOf(true, false)) {
            world = label + twice + Code(labelBar(FakeLabel.IPHONE_B, "CODE_128", 100f, 200f, len = 100f))
            assertEquals(label.map { it.read.raw }.toSet() - FakeLabel.IPHONE_A + FakeLabel.IPHONE_B, decode(photo(640, 480), spot, crew).first.values())
        }
    }

    @Test fun a_big_photo_keeps_what_it_read_when_the_extra_half_size_look_fails() {
        val file = photo(2720, 480)
        val wide = GuideSpot(0, 0, 1360, 240)
        val (whole, asked) = decode(file, wide, crew = true)
        assertTrue("$asked", "조각 막대 1배" in asked)
        assertFalse(whole.reads.isEmpty())
        for (crew in listOf(true, false)) for (failure in failures) {
            assertEquals("$failure", whole.values(), decode(file, wide, crew) { if (it.endsWith("1배")) throw failure }.first.values())
        }
    }

    @Test fun threads_go_away_even_when_the_photo_cannot_be_opened() {
        val broken = File.createTempFile("photo", ".jpg").apply { deleteOnExit(); writeText("사진이 아니에요") }
        assertThrows(IllegalStateException::class.java) { decode(broken, spot, crew = true) }
        assertTrue(crewGone())
    }
}
