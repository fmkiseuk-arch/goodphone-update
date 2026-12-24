package kr.goodphone.boxscan

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.media.Image
import androidx.camera.core.ImageInfo
import androidx.camera.core.ImageProxy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.nio.ByteBuffer

/**
 * 라벨 사진 만들기(EvidenceMaker)를 실제 안드로이드 그래픽 엔진으로 시험해요(폰 없이, Robolectric).
 * 영상에서 자르고 바로 세운 조각이 맞는 자리인지, 음영과 꼬리표가 바코드 위에 그려지는지 픽셀로 확인해요.
 * 번호는 모두 가짜예요.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EvidenceMakerTest {
    @get:Rule val tmp = TemporaryFolder()

    private val barcode = Box(100f, 300f, 380f, 330f) // 바로 선 영상에서 번호 바코드 자리
    private val corner = Box(20f, 250f, 60f, 290f) // 방향을 확인할 파란 네모(바코드 왼쪽 위)
    private val serial = RawRead("SQW3RT5YU8P", "CODE_128", barcode)

    /** 가짜 카메라 영상: 크기와 밝기 평면만 있어요([EvidenceMaker.cut]이 쓰는 것). */
    private class FakeProxy(private val w: Int, private val h: Int, private val luma: ByteArray, private val stride: Int) : ImageProxy {
        override fun close() {}
        override fun getCropRect() = Rect(0, 0, w, h)
        override fun setCropRect(rect: Rect?) {}
        override fun getFormat() = 35
        override fun getWidth() = w
        override fun getHeight() = h
        override fun getImageInfo(): ImageInfo = throw UnsupportedOperationException()
        override fun getImage(): Image? = null
        override fun getPlanes(): Array<ImageProxy.PlaneProxy> = arrayOf(
            object : ImageProxy.PlaneProxy {
                override fun getRowStride() = stride
                override fun getPixelStride() = 1
                override fun getBuffer(): ByteBuffer = ByteBuffer.wrap(luma)
            },
        )
    }

    /**
     * 카메라가 주는 방향(센서 방향)의 색 있는 영상을 만들어요: 바로 선 장면(흰 바탕, 검은 바코드, 파란 네모)을
     * [rotation]도 돌려야 바로 서게 눕혀서 그려요. 센서 영상 크기는 [w] × [h].
     */
    private fun sensorFrame(w: Int, h: Int, rotation: Int): Bitmap {
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(Color.WHITE)
        fun fill(box: Box, color: Int) {
            val s = toSensor(box, rotation, w, h)
            canvas.drawRect(s.l, s.t, s.r, s.b, Paint().apply { this.color = color })
        }
        fill(barcode, Color.BLACK)
        fill(corner, Color.BLUE)
        return bmp
    }

    private fun lumaPlane(bmp: Bitmap, stride: Int): ByteArray {
        val px = IntArray(bmp.width * bmp.height)
        bmp.getPixels(px, 0, bmp.width, 0, 0, bmp.width, bmp.height)
        val gray = lumaOf(px, bmp.width, bmp.height)
        val out = ByteArray(stride * bmp.height)
        for (y in 0 until bmp.height) System.arraycopy(gray.px, y * bmp.width, out, y * stride, bmp.width)
        return out
    }

    private fun red(c: Int) = Color.red(c)
    private fun green(c: Int) = Color.green(c)
    private fun blue(c: Int) = Color.blue(c)
    private fun isWhite(c: Int) = red(c) > 235 && green(c) > 235 && blue(c) > 235
    private fun isBlack(c: Int) = red(c) < 40 && green(c) < 40 && blue(c) < 40
    private fun isBlue(c: Int) = blue(c) > 180 && red(c) < 80 && green(c) < 80


    /** 시험 도구: EVIDENCE_OUT 폴더가 있으면 만든 사진을 거기에 내보내요(눈으로 보려고). */
    private fun export(file: File, name: String) {
        val dir = System.getenv("EVIDENCE_OUT") ?: return
        file.copyTo(File(File(dir).apply { mkdirs() }, name), overwrite = true)
    }

    // 세로로 든 폰: 카메라 영상은 가로 640 × 세로 480으로 누워서 오고, 90도 돌려야 바로 서요(바로 선 영상 480 × 640).
    @Test fun the_label_is_cut_out_upright_from_a_sideways_frame() {
        val frame = sensorFrame(640, 480, 90)
        val proxy = FakeProxy(640, 480, lumaPlane(frame, 640), 640)
        val guide = Box(24f, 200f, 456f, 420f)
        val crop = evidenceCrop(barcode, guide, 480, 640) // 가이드를 10% 넓힌 범위
        val piece = EvidenceMaker.cut(proxy, frame, crop, 90)
        assertNotNull(piece)
        piece!!
        assertEquals(480, piece.bitmap.width)
        assertEquals(264, piece.bitmap.height) // 178 ~ 442
        assertEquals(0f, piece.originX, 0f)
        assertEquals(178f, piece.originY, 0f)
        // 바코드와 파란 네모가 바로 선 자리에 있어요
        assertTrue(isBlack(piece.bitmap.getPixel(240, 315 - 178)))
        assertTrue(isBlue(piece.bitmap.getPixel(40, 270 - 178)))
        assertTrue(isWhite(piece.bitmap.getPixel(430, 315 - 178)))
        assertTrue(isWhite(piece.bitmap.getPixel(240, 250 - 178)))
        assertFalse(frame.isRecycled) // 영상 전체 그림은 부른 쪽이 치워요
        piece.bitmap.recycle()
    }

    // 폰을 어느 쪽으로 들든(0·90·180·270도) 조각은 바로 서고, 표시가 제자리에 있어요.
    @Test fun every_rotation_gives_the_same_upright_piece() {
        for (rotation in listOf(0, 90, 180, 270)) {
            val sideways = rotation % 180 != 0
            val w = if (sideways) 640 else 480
            val h = if (sideways) 480 else 640
            val frame = sensorFrame(w, h, rotation)
            val proxy = FakeProxy(w, h, lumaPlane(frame, w), w)
            val crop = Box(10f, 200f, 470f, 400f)
            val piece = EvidenceMaker.cut(proxy, frame, crop, rotation)!!
            assertEquals("$rotation", 460, piece.bitmap.width)
            assertEquals("$rotation", 200, piece.bitmap.height)
            assertEquals("$rotation", 10f, piece.originX, 0f)
            assertEquals("$rotation", 200f, piece.originY, 0f)
            assertTrue("$rotation 바코드", isBlack(piece.bitmap.getPixel(240 - 10, 315 - 200)))
            assertTrue("$rotation 파란 네모", isBlue(piece.bitmap.getPixel(40 - 10, 270 - 200)))
            assertTrue("$rotation 바탕", isWhite(piece.bitmap.getPixel(430 - 10, 380 - 200)))
            piece.bitmap.recycle()
        }
    }

    // 색 변환이 안 되는 폰에서는 밝기만으로 흑백 조각을 만들어요. 줄 끝에 빈칸이 있는 영상(줄 간격 > 폭)도 맞게 읽어요.
    @Test fun without_colour_the_piece_is_grey_but_in_the_same_place() {
        for (rotation in listOf(90, 270)) {
            val frame = sensorFrame(640, 480, rotation)
            val proxy = FakeProxy(640, 480, lumaPlane(frame, 672), 672)
            val piece = EvidenceMaker.cut(proxy, null, Box(10f, 200f, 470f, 400f), rotation)!!
            assertEquals(460, piece.bitmap.width)
            assertEquals(200, piece.bitmap.height)
            assertTrue("$rotation 바코드", isBlack(piece.bitmap.getPixel(240 - 10, 315 - 200)))
            val marker = piece.bitmap.getPixel(40 - 10, 270 - 200) // 파란색의 밝기(29)쯤 되는 회색
            assertTrue("$rotation 네모", red(marker) in 15..60 && red(marker) == green(marker) && green(marker) == blue(marker))
            assertTrue("$rotation 바탕", isWhite(piece.bitmap.getPixel(430 - 10, 380 - 200)))
            piece.bitmap.recycle()
        }
    }

    /** 테두리 색(진한 초록)인지. */
    private fun isOutline(c: Int) = green(c) > 150 && red(c) < 110 && blue(c) in 60..170

    /** 아래 띠(검은 바탕)인지. */
    private fun isStrip(c: Int) = red(c) < 60 && green(c) < 60 && blue(c) < 60

    // 저장하는 사진: 바코드에는 얇은 초록 테두리(라벨 글씨를 가리지 않게), 번호는 사진 아래 검은 띠에 적어요.
    @Test fun the_saved_picture_outlines_the_barcode_and_names_the_number_below() {
        val frame = sensorFrame(640, 480, 90)
        val proxy = FakeProxy(640, 480, lumaPlane(frame, 640), 640)
        val piece = EvidenceMaker.cut(proxy, frame, evidenceCrop(barcode, Box(24f, 200f, 456f, 420f), 480, 640), 90)!!
        val file = tmp.newFile("label.jpg")
        assertTrue(EvidenceMaker.saveLabel(piece, listOf(serial), setOf("QW3RT5YU8P"), null, file))
        assertTrue(piece.bitmap.isRecycled) // 저장하면서 조각을 치워요
        export(file, "label-live.jpg")
        val saved = BitmapFactory.decodeFile(file.absolutePath)
        assertEquals(480, saved.width)
        assertTrue("사진(264) 아래에 띠가 붙어요: ${saved.height}", saved.height in 284..330)
        // 바코드(조각에서 x 100~380, y 122~152)를 초록 테두리가 둘러요: 위·아래·왼쪽·오른쪽 변 어딘가에 초록 줄
        fun column(x: Int, ys: IntRange) = ys.any { isOutline(saved.getPixel(x, it)) }
        fun row(y: Int, xs: IntRange) = xs.any { isOutline(saved.getPixel(it, y)) }
        assertTrue("위 변", column(240, 112..122))
        assertTrue("아래 변", column(240, 152..162))
        assertTrue("왼쪽 변", row(137, 90..100))
        assertTrue("오른쪽 변", row(137, 380..390))
        // 테두리 밖의 라벨(글씨가 있을 자리)은 그대로예요: 예전 꼬리표 자리도, 멀리 떨어진 곳도
        assertTrue(isWhite(saved.getPixel(98, 100)))
        assertTrue(isWhite(saved.getPixel(240, 105)))
        assertTrue(isWhite(saved.getPixel(240, 230)))
        assertTrue(isBlue(saved.getPixel(40, 92)))
        // 바코드 막대는 여전히 검게 보여요(아주 옅은 초록만 덮여요)
        val bar = saved.getPixel(240, 137)
        assertTrue("막대: $bar", red(bar) < 40 && green(bar) < 70 && blue(bar) < 50)
        // 아래 띠: 검은 바탕에 밝은 글씨("✔ 아이폰 QW3RT5YU8P")
        assertTrue(isStrip(saved.getPixel(2, saved.height - 2)))
        assertTrue(isStrip(saved.getPixel(477, 266)))
        val bright = (0 until 300).count { x -> (266 until saved.height).any { y -> green(saved.getPixel(x, y)) > 170 } }
        assertTrue("띠에 글씨가 있어요: $bright", bright > 40)
    }

    @Test fun another_number_in_the_same_picture_is_not_marked() {
        val frame = sensorFrame(640, 480, 90)
        val proxy = FakeProxy(640, 480, lumaPlane(frame, 640), 640)
        val piece = EvidenceMaker.cut(proxy, frame, Box(0f, 178f, 480f, 442f), 90)!!
        val file = tmp.newFile("other.jpg")
        // 이 사진은 다른 번호의 사진이에요: 이 바코드에는 표시하지 않고, 아래 띠도 없어요
        assertTrue(EvidenceMaker.saveLabel(piece, listOf(serial), setOf("ZZ9YY8XX7W"), null, file))
        val saved = BitmapFactory.decodeFile(file.absolutePath)
        assertEquals(264, saved.height)
        assertTrue(isWhite(saved.getPixel(240, 117)))
        assertTrue(isBlack(saved.getPixel(240, 137)))
    }

    @Test fun a_hand_typed_number_is_named_in_the_strip() {
        val frame = sensorFrame(640, 480, 90)
        val proxy = FakeProxy(640, 480, lumaPlane(frame, 640), 640)
        val piece = EvidenceMaker.cut(proxy, frame, Box(0f, 178f, 480f, 442f), 90)!!
        val file = tmp.newFile("manual.jpg")
        assertTrue(EvidenceMaker.saveLabel(piece, emptyList(), null, "직접 넣음 · 갤럭시 1234567", file))
        export(file, "label-manual.jpg")
        val saved = BitmapFactory.decodeFile(file.absolutePath)
        assertTrue(saved.height in 284..330)
        assertTrue(isWhite(saved.getPixel(14, 14))) // 사진 위에는 아무것도 덮지 않아요
        assertTrue(isBlack(saved.getPixel(240, 137))) // 바코드도 그대로
        assertTrue(isStrip(saved.getPixel(2, saved.height - 2)))
        val bright = (0 until 400).count { x -> (266 until saved.height).any { y -> green(saved.getPixel(x, y)) > 170 } }
        assertTrue("띠에 글씨가 있어요: $bright", bright > 40)
    }

    // 큰 조각은 긴 변 1600픽셀로 줄여 저장하고, 테두리도 같은 비율로 옮겨요.
    @Test fun big_pieces_are_scaled_down_with_their_outlines() {
        val big = Bitmap.createBitmap(3200, 1600, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        Canvas(big).drawRect(1000f, 800f, 2200f, 880f, Paint().apply { color = Color.BLACK })
        val file = tmp.newFile("big.jpg")
        // 조각의 왼쪽 위가 영상의 (100, 50)이라, 영상 좌표의 바코드는 (1100, 850)~(2300, 930)
        val read = RawRead("SQW3RT5YU8P", "CODE_128", Box(1100f, 850f, 2300f, 930f))
        assertTrue(EvidenceMaker.saveLabel(EvidencePiece(big, 100f, 50f), listOf(read), null, null, file))
        assertTrue(big.isRecycled)
        val saved = BitmapFactory.decodeFile(file.absolutePath)
        assertEquals(1600, saved.width)
        assertTrue(saved.height in 860..960) // 800 + 띠
        // 바코드는 (500, 400)~(1100, 440)로 줄어요. 그 둘레에 테두리
        assertTrue((380..400).any { isOutline(saved.getPixel(800, it)) })
        assertTrue((440..460).any { isOutline(saved.getPixel(800, it)) })
        assertTrue((480..500).any { isOutline(saved.getPixel(it, 420)) })
        assertTrue(isWhite(saved.getPixel(800, 360)))
        assertTrue(isWhite(saved.getPixel(800, 700)))
        assertTrue(isStrip(saved.getPixel(1590, saved.height - 3)))
    }

    // 박스 여러 개가 찍힌 사진: 번호마다 번호표(1, 2 …)를 바코드 모서리에 달고, 아래 띠에 "1. … 2. …"를 적어요.
    @Test fun several_numbers_get_badges_and_a_list() {
        val photo = Bitmap.createBitmap(1200, 900, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        val canvas = Canvas(photo)
        val black = Paint().apply { color = Color.BLACK }
        canvas.drawRect(300f, 200f, 900f, 240f, black)
        canvas.drawRect(300f, 600f, 900f, 640f, black)
        val file = tmp.newFile("two.jpg")
        val galaxy = "SMA175AA1234567".let { it + check43(it) }
        val reads = listOf(
            RawRead(galaxy, "CODE_128", Box(300f, 600f, 900f, 640f)),
            RawRead("SQW3RT5YU8P", "CODE_128", Box(300f, 200f, 900f, 240f)),
        )
        assertTrue(EvidenceMaker.saveLabel(EvidencePiece(photo, 0f, 0f), reads, null, null, file))
        export(file, "two-numbers.jpg")
        val saved = BitmapFactory.decodeFile(file.absolutePath)
        assertEquals(1200, saved.width)
        assertTrue(saved.height > 930)
        // 번호표: 각 바코드의 왼쪽 위 모서리에 초록 동그라미(반지름 20픽셀쯤)
        fun badgeAt(x: Int, y: Int) = (-14..14).count { d -> isOutline(saved.getPixel(x + d, y)) } > 6
        assertTrue("위 바코드 번호표", badgeAt(296, 180))
        assertTrue("아래 바코드 번호표", badgeAt(296, 580))
        assertTrue(isWhite(saved.getPixel(600, 420))) // 두 바코드 사이는 그대로
    }

    /** 시험용: Code 39 mod 43 검사 글자. */
    private fun check43(body: String): Char {
        val table = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%"
        return table[body.sumOf { table.indexOf(it) } % 43]
    }

    // 사진(사진으로 읽기, 사진 파일): 사진 전체를 줄인 사본에 읽힌 박스들을 칠해요.
    @Test fun a_photo_gets_a_marked_copy() {
        val photo = Bitmap.createBitmap(2400, 1800, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        Canvas(photo).drawRect(600f, 900f, 1500f, 960f, Paint().apply { color = Color.BLACK })
        val source = tmp.newFile("photo.jpg")
        source.outputStream().use { photo.compress(Bitmap.CompressFormat.JPEG, 95, it) }
        photo.recycle()
        val copy = File(tmp.root, "marked-photo.jpg")
        val read = RawRead("SQW3RT5YU8P", "CODE_128", Box(600f, 900f, 1500f, 960f))
        val imei = RawRead("352593000000016", "CODE_128", Box(600f, 1200f, 1500f, 1260f)) // 번호가 아닌 바코드는 칠하지 않아요
        assertTrue(EvidenceMaker.savePhotoCopy(source, listOf(read, imei), 2400, null, copy))
        export(copy, "photo-marked.jpg")
        val saved = BitmapFactory.decodeFile(copy.absolutePath)
        assertEquals(2000, saved.width) // 긴 변 2000픽셀로
        assertTrue(saved.height in 1560..1700) // 1500 + 띠
        // 바코드는 (500, 750)~(1250, 800)로 줄어요. 그 둘레에 초록 테두리, 막대는 그대로 검게
        assertTrue((725..750).any { isOutline(saved.getPixel(875, it)) })
        assertTrue((800..825).any { isOutline(saved.getPixel(875, it)) })
        val bar = saved.getPixel(875, 775)
        assertTrue("막대: $bar", red(bar) < 40 && green(bar) < 70 && blue(bar) < 50)
        assertTrue(isWhite(saved.getPixel(875, 700))) // 바코드 위(글씨가 있을 자리)는 그대로
        assertTrue(isWhite(saved.getPixel(875, 1025))) // IMEI 자리(y 1000~1050) 근처도 그대로
        assertTrue(isWhite(saved.getPixel(1700, 300)))
        assertTrue(isStrip(saved.getPixel(1990, saved.height - 3)))
    }

    // 폰으로 찍은 큰 사진(4000픽셀)은 절반으로 줄여서 열어요. 읽은 자리(원래 사진 좌표)도 그만큼 줄여서 표시해야 해요(검토에서 짚은 빈틈).
    @Test fun a_big_photo_is_opened_smaller_and_the_outline_follows() {
        val photo = Bitmap.createBitmap(4000, 3000, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        Canvas(photo).drawRect(1000f, 1800f, 3000f, 1900f, Paint().apply { color = Color.BLACK })
        val source = tmp.newFile("big-photo.jpg")
        source.outputStream().use { photo.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        photo.recycle()
        val copy = File(tmp.root, "marked-big.jpg")
        val read = RawRead("SQW3RT5YU8P", "CODE_128", Box(1000f, 1800f, 3000f, 1900f))
        assertTrue(EvidenceMaker.savePhotoCopy(source, listOf(read), 4000, null, copy))
        val saved = BitmapFactory.decodeFile(copy.absolutePath)
        assertEquals(2000, saved.width)
        // 바코드는 (500, 900)~(1500, 950)로 줄어요. 그 둘레에 테두리, 그 밖은 그대로
        assertTrue((875..900).any { isOutline(saved.getPixel(1000, it)) })
        assertTrue((950..975).any { isOutline(saved.getPixel(1000, it)) })
        assertTrue((475..500).any { isOutline(saved.getPixel(it, 925)) })
        assertTrue(isWhite(saved.getPixel(1000, 800)))
        assertTrue(isWhite(saved.getPixel(1000, 1300)))
    }

    // 폰을 세워 찍은 사진은 눕혀서 저장되고 "돌려서 보라"는 표시(EXIF)가 붙어요. 읽은 자리는 바로 세운 사진 기준이에요.
    @Test fun a_photo_saved_sideways_is_marked_in_its_upright_position() {
        // 파일 속 그림(가로 1600 × 세로 1200)을 시계 방향으로 90도 돌려야 바로 서요 → 바로 선 사진은 1200 × 1600.
        // 바로 선 사진의 (300, 700)~(900, 760)에 막대가 오게, 파일에는 눕혀서 그려요.
        val stored = Bitmap.createBitmap(1600, 1200, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        val upright = Box(300f, 700f, 900f, 760f)
        val s = toSensor(upright, 90, 1600, 1200)
        Canvas(stored).drawRect(s.l, s.t, s.r, s.b, Paint().apply { color = Color.BLACK })
        val source = tmp.newFile("sideways.jpg")
        source.outputStream().use { stored.compress(Bitmap.CompressFormat.JPEG, 92, it) }
        stored.recycle()
        androidx.exifinterface.media.ExifInterface(source.absolutePath).apply {
            setAttribute(androidx.exifinterface.media.ExifInterface.TAG_ORIENTATION, androidx.exifinterface.media.ExifInterface.ORIENTATION_ROTATE_90.toString())
            saveAttributes()
        }
        val copy = File(tmp.root, "marked-sideways.jpg")
        assertTrue(EvidenceMaker.savePhotoCopy(source, listOf(RawRead("SQW3RT5YU8P", "CODE_128", upright)), 1200, null, copy))
        val saved = BitmapFactory.decodeFile(copy.absolutePath)
        assertEquals(1200, saved.width)
        assertTrue(saved.height > 1600)
        val bar = saved.getPixel(600, 730)
        assertTrue("막대가 바로 선 자리에: $bar", red(bar) < 40 && green(bar) < 70 && blue(bar) < 50)
        assertTrue((680..700).any { isOutline(saved.getPixel(600, it)) })
        assertTrue((760..780).any { isOutline(saved.getPixel(600, it)) })
        assertTrue(isWhite(saved.getPixel(600, 400)))
    }

    @Test fun a_missing_photo_just_reports_failure() {
        val copy = File(tmp.root, "none.jpg")
        assertFalse(EvidenceMaker.savePhotoCopy(File(tmp.root, "no-such.jpg"), emptyList(), 2400, null, copy))
        assertFalse(copy.exists())
    }
}
