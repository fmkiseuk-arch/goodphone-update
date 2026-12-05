package kr.goodphone.boxscan

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import androidx.exifinterface.media.ExifInterface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.abs

/**
 * 사진 한 장의 라벨 글씨(0.0.14, [사진으로 읽기]·사진에서 읽기): 읽힌 번호마다 그 라벨 칸을 바로 세워 잘라 글씨 엔진에 한 번 넘겨요.
 * 사진은 EXIF 방향대로 돌려야 바로 서고, 아주 큰 사진은 줄여서 열어요. 가짜 엔진이 자른 그림에서 검은 점(라벨 글씨 대신)을 찾아,
 * 그것이 라벨 칸의 맞는 자리(SM- 줄)에 왔는지 봐요. 번호는 모두 가짜예요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PhotoTextTest {
    @get:Rule val tmp = TemporaryFolder()

    /** 자른 그림에서 검은 점의 가운데를 찾아 그 자리에 갤럭시 A17 그레이 라벨 세 줄이 있는 것처럼 돌려줘요. 검은 점이 없으면 빈 줄. */
    private class SpotReader(override var state: TextState = TextState.READY) : TextReader {
        var prepares = 0
        val spots = ArrayList<Pair<Float, Float>>()
        val timeouts = ArrayList<Long>()

        override fun prepare() {
            prepares++
        }

        override fun read(img: Luma, timeoutMs: Long): List<PixelLine>? {
            timeouts += timeoutMs
            var sx = 0.0
            var sy = 0.0
            var n = 0
            for (y in 0 until img.h) for (x in 0 until img.w) {
                if ((img.px[y * img.w + x].toInt() and 0xFF) < 100) {
                    sx += x
                    sy += y
                    n++
                }
            }
            if (n == 0) return emptyList()
            val cx = (sx / n).toFloat()
            val cy = (sy / n).toFloat()
            spots += cx to cy
            return listOf(
                PixelLine("SM-A175NZAAKOC", cx, cy),
                PixelLine("이통사용 / 그레이", cx, cy + 0.08f * TEXT_PX_PER_L),
                PixelLine("제조연월 : 202606 (128GB)", cx + 0.07f * TEXT_PX_PER_L, cy + 0.15f * TEXT_PX_PER_L),
            )
        }

        override fun close() {}
    }

    /** 갤럭시 번호 바코드(바로 선 사진 좌표, 가운데 ([cx], [cy]), 길이 [len], 가로). */
    private fun number(cx: Float, cy: Float, len: Float) = labelBar(FakeLabel.A17, "CODE_128", cx, cy, len = len)

    /**
     * 바로 선 모습이 가로 [w] × 세로 [h]인 흰 사진에, 번호 바코드 [bar] 기준 SM- 줄 자리(u −0.27, v −0.33)에 검은 띠를 그려
     * EXIF 방향 [rotation]으로 저장해요: 파일 속 그림은 바로 선 그림을 거꾸로 돌린 것이고, 보는 앱이 EXIF대로 돌려야 바로 서요.
     */
    private fun photo(name: String, w: Int, h: Int, bar: RawRead, rotation: Int): File {
        val upright = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(upright)
        canvas.drawColor(Color.WHITE)
        val a = bar.axis!!
        val l = a.length
        val x = a.cx + l * -0.27f
        val y = a.cy + l * -0.33f
        canvas.drawRect(x - 0.12f * l, y - 0.02f * l, x + 0.12f * l, y + 0.02f * l, Paint().apply { color = Color.BLACK })
        val stored = if (rotation == 0) upright else Bitmap.createBitmap(upright, 0, 0, w, h, Matrix().apply { postRotate(-rotation.toFloat()) }, true)
        val file = File(tmp.root, name)
        file.outputStream().use { stored.compress(Bitmap.CompressFormat.JPEG, 95, it) }
        if (rotation != 0) {
            val tag = when (rotation) {
                90 -> ExifInterface.ORIENTATION_ROTATE_90
                180 -> ExifInterface.ORIENTATION_ROTATE_180
                else -> ExifInterface.ORIENTATION_ROTATE_270
            }
            ExifInterface(file.absolutePath).apply {
                setAttribute(ExifInterface.TAG_ORIENTATION, tag.toString())
                saveAttributes()
            }
        }
        return file
    }

    /** SM- 줄(u −0.27, v −0.33)이 자른 그림에 오는 자리(픽셀). */
    private val smAt = Pair((-0.27f - TextWindows.GALAXY.crop.u0) * TEXT_PX_PER_L, (-0.33f - TextWindows.GALAXY.crop.v0) * TEXT_PX_PER_L)

    private fun assertNear(spot: Pair<Float, Float>, what: String) {
        assertTrue("$what: 검은 점이 ${spot}에 왔어요(맞는 자리 $smAt)", abs(spot.first - smAt.first) < 8f && abs(spot.second - smAt.second) < 8f)
    }

    @Test fun photoLabelFollowsExifRotation() {
        for (rotation in listOf(0, 90, 180, 270)) {
            val bar = number(600f, 1000f, 400f)
            val file = photo("r$rotation.jpg", 1200, 1600, bar, rotation)
            val reader = SpotReader()
            val labels = LabelTracker()
            val read = PhotoText.read(file, PhotoResult(1200, 1600, listOf(bar), 10, listOf(1, 0)), reader, labels)
            assertEquals("돌림 $rotation", 1, read)
            assertEquals("돌림 $rotation: 검은 점을 찾았어요", 1, reader.spots.size)
            assertNear(reader.spots[0], "돌림 $rotation")
            val settled = labels.settled("1112223")
            assertEquals("돌림 $rotation", "SM-A175NZAA", settled?.vote)
            assertEquals(ModelName("갤럭시 A17", "그레이", "128GB"), settled?.name)
        }
    }

    @Test fun bigPhotoIsOpenedSmaller() {
        // 긴 변이 4096px을 넘는 사진은 절반으로 줄여 열어요(바코드 자리는 원래 사진 좌표예요)
        val bar = number(2000f, 520f, 400f)
        val file = photo("big.jpg", 4200, 700, bar, 0)
        val reader = SpotReader()
        val labels = LabelTracker()
        assertEquals(1, PhotoText.read(file, PhotoResult(4200, 700, listOf(bar), 10, listOf(1, 0)), reader, labels))
        assertNear(reader.spots.single(), "큰 사진")
        assertEquals("SM-A175NZAA", labels.settled("1112223")?.vote)
    }

    @Test fun photoSkipsWhatItCannotOrNeedNotRead() {
        val bar = number(600f, 1000f, 400f)
        val file = photo("skip.jpg", 1200, 1600, bar, 0)
        val result = PhotoResult(1200, 1600, listOf(bar), 10, listOf(1, 0))
        // 엔진이 준비되지 않았으면 준비만 부탁하고 읽지 않아요(번호의 읽은 횟수도 그대로)
        val preparing = SpotReader(TextState.PREPARING)
        val labels = LabelTracker()
        assertEquals(0, PhotoText.read(file, result, preparing, labels))
        assertEquals(1, preparing.prepares)
        assertEquals(0, labels.attempts("1112223"))
        // 정해진 번호도 정해진 뒤 10번 더 다시 읽어요(어긋난 읽기가 오면 다시 안 정해지게, 최종 검토 C4), 그 뒤로는 읽지 않아요
        val reader = SpotReader()
        repeat(CONFIRM_READS + 1) { assertEquals("${it + 1}번째", 1, PhotoText.read(file, result, reader, labels)) } // 첫 번째에 정해지고 10번 더
        assertEquals("SM-A175NZAA", labels.settled("1112223")?.vote)
        assertEquals(0, PhotoText.read(file, result, reader, labels))
        assertEquals(CONFIRM_READS + 1, reader.spots.size)
        // 라벨 글씨 칸이 사진 밖이면(번호 바코드가 사진 맨 위) 읽지 않아요
        val top = number(600f, 60f, 400f)
        val fresh = LabelTracker()
        assertEquals(0, PhotoText.read(file, PhotoResult(1200, 1600, listOf(top), 10, listOf(1, 0)), SpotReader(), fresh))
        assertEquals(0, fresh.attempts("1112223"))
        // 못 여는 파일이면 읽지 않아요(찍는 화면은 그대로 가요)
        val broken = File(tmp.root, "broken.jpg").apply { writeText("사진 아님") }
        val none = LabelTracker()
        assertEquals(0, PhotoText.read(broken, result, SpotReader(), none))
        assertNull(none.settled("1112223"))
    }

    @Test fun photoChecksModelCode() {
        // 번호 바코드의 모델 코드(SMA175AK = 블랙 코드)와 라벨 SKU(SM-A175NZAA = 그레이)가 어긋나면 정하지 않아요(의심 하나)
        val bar = labelBar(FakeLabel.galaxy("SMA175AK4445556"), "CODE_128", 600f, 1000f, len = 400f)
        val file = photo("code.jpg", 1200, 1600, bar, 0)
        val labels = LabelTracker()
        assertEquals(1, PhotoText.read(file, PhotoResult(1200, 1600, listOf(bar), 10, listOf(1, 0)), SpotReader(), labels))
        assertNull(labels.settled("4445556"))
        assertEquals(1, labels.doubts("4445556"))
    }

    @Test fun photoLookalikeNeedsTwoPhotos() {
        // 폴드8 그라파이트는 폴드8 울트라와 글씨가 같아요(숫자 하나 차이 모델): 번호 바코드에 모델 코드가 없는 박스는 사진 한 장으로는 안 정해지고,
        // 같은 박스 사진이 두 장 있어야(두 번 같게 읽혀야) 정해져요(0.0.15. 0.0.14: 의심만 쌓여 안 정해져요)
        val bar = labelBar(FakeLabel.S947, "CODE_128", 600f, 1000f, len = 400f) // 번호 4445556, 모델 코드가 없는 번호 바코드
        val file = photo("fold.jpg", 1200, 1600, bar, 0)
        val result = PhotoResult(1200, 1600, listOf(bar), 10, listOf(1, 0))
        val reader = FakeTextReader(lines = FakeTextReader.FOLD8_GRAPHITE)
        val labels = LabelTracker()
        assertEquals(1, PhotoText.read(file, result, reader, labels))
        assertNull(labels.settled("4445556"))
        assertEquals(0, labels.doubts("4445556"))
        assertEquals(1, labels.attempts("4445556"))
        // 같은 박스의 사진 한 장 더
        assertEquals(1, PhotoText.read(file, result, reader, labels))
        assertEquals(ModelName("갤럭시 Z 폴드8", "그라파이트", "256GB"), labels.settled("4445556")?.name)
    }

    @Test fun photoReadCapIsRemainingBudget() {
        // 사진 한 장의 글씨 읽기 시간(budgetMs) 안에서만 기다려요: 한 번 읽기의 한도는 남은 시간(20초보다 짧으면)
        val bar = number(600f, 1000f, 400f)
        val file = photo("cap.jpg", 1200, 1600, bar, 0)
        val reader = SpotReader()
        assertEquals(1, PhotoText.read(file, PhotoResult(1200, 1600, listOf(bar), 10, listOf(1, 0)), reader, LabelTracker(), budgetMs = 3_000L))
        assertTrue("${reader.timeouts}", reader.timeouts.single() in 1L..3_000L)
    }
}
