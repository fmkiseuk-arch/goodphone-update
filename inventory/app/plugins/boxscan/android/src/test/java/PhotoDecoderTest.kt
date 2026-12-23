package kr.goodphone.boxscan

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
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

    /** 세로 줄무늬 사진 파일(라벨이 있는 것처럼). 줄이거나 키워도 줄무늬가 남게 굵은 줄이에요. */
    private fun photo(w: Int, h: Int): File {
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.rgb(230, 230, 230)) }
        val black = Paint().apply { color = Color.rgb(30, 30, 30) }
        Canvas(bmp).run { for (x in 16 until w step 32) drawRect(x.toFloat(), 0f, x + 16f, h.toFloat(), black) }
        return File.createTempFile("photo", ".png").apply { deleteOnExit() }.also { f -> f.outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) } }
    }

    /** 가짜 엔진은 그림의 폭으로 몇 배인지 알아요: 사진은 2배, 키우면 4배, 반으로 줄이면 1배. */
    private fun decode(file: File, spot: GuideSpot, crew: Boolean, during: (String) -> Unit = {}): Pair<PhotoResult, List<String>> {
        val parts = WorldParts(world ?: label, spot, during)
        PhotoDecoder.engineFactory = { SplitEngine(parts, if (crew) ScanCrew() else null) }
        return PhotoDecoder.decode(file) to parts.asked
    }

    private fun PhotoResult.values() = reads.map { it.raw }.toSet()

    private val spot = GuideSpot(0, 0, 320, 240)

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
            val (kept, _) = decode(file, spot, crew) { if ("또렷한" in it) throw OutOfMemoryError() }
            assertEquals(seen, kept.values())
        }
    }

    @Test fun a_big_photo_keeps_what_it_read_when_the_extra_half_size_look_fails() {
        val file = photo(2720, 480)
        val wide = GuideSpot(0, 0, 1360, 240)
        val (whole, asked) = decode(file, wide, crew = true)
        assertTrue("$asked", "조각 막대 1배" in asked)
        val (kept, _) = decode(file, wide, crew = true) { if (it.endsWith("1배")) throw OutOfMemoryError() }
        assertEquals(whole.values(), kept.values())
        assertFalse(kept.reads.isEmpty())
    }

    @Test fun threads_go_away_even_when_the_photo_cannot_be_opened() {
        val broken = File.createTempFile("photo", ".jpg").apply { deleteOnExit(); writeText("사진이 아니에요") }
        assertThrows(IllegalStateException::class.java) { decode(broken, spot, crew = true) }
        assertTrue(crewGone())
    }
}
