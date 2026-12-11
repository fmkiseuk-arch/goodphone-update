package kr.goodphone.boxscan

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

/**
 * 라벨 칸 자르기(0.0.14): 번호 줄 바코드의 방향으로 라벨 칸을 바로 세워 자르고, 읽힌 줄 가운데 라벨 칸 안의 것만 골라요.
 * 카메라 영상은 센서 방향(돌려야 바로 서요)이라, 돌아간 영상에서도 같은 그림이 나와야 해요.
 */
class TextLinkTest {
    private val px = 100f // 시험은 작게(1 L = 100px)

    /** 바로 선 그림(가로 [w] × 세로 [h]): [axis] 기준 u·v 칸 [rect] 안은 검정(0), 밖은 흰색(240). */
    private fun upright(w: Int, h: Int, axis: Axis, rect: Span): Luma {
        val out = ByteArray(w * h)
        val l = axis.length
        val ux = (axis.x1 - axis.x0) / l
        val uy = (axis.y1 - axis.y0) / l
        for (y in 0 until h) for (x in 0 until w) {
            val dx = x + 0.5f - axis.cx
            val dy = y + 0.5f - axis.cy
            val u = (dx * ux + dy * uy) / l
            val v = (-dx * uy + dy * ux) / l
            val inside = u in rect.u0..rect.u1 && v in rect.v0..rect.v1
            out[y * w + x] = (if (inside) 0 else 240).toByte()
        }
        return Luma(w, h, out)
    }

    /** 바로 선 그림을 [rotation]도(시계 방향)로 돌려 봐야 바로 서는 센서 영상으로 바꿔요(uprightPoint의 거꾸로). */
    private fun sensor(up: Luma, rotation: Int): Triple<ByteArray, Int, Int> {
        val sideways = rotation % 180 != 0
        val sw = if (sideways) up.h else up.w
        val sh = if (sideways) up.w else up.h
        val out = ByteArray(sw * sh)
        for (y in 0 until sh) for (x in 0 until sw) {
            val (ux, uy) = when (rotation) {
                90 -> Pair(sh - 1 - y, x)
                180 -> Pair(sw - 1 - x, sh - 1 - y)
                270 -> Pair(y, sw - 1 - x)
                else -> Pair(x, y)
            }
            out[y * sw + x] = up.px[uy * up.w + ux]
        }
        return Triple(out, sw, sh)
    }

    private fun at(l: Luma, x: Int, y: Int) = l.px[y * l.w + x].toInt() and 0xFF

    /** 그림에서 검은 칸(64 아래)의 가운데. */
    private fun darkCentre(l: Luma): Pair<Float, Float> {
        var sx = 0f; var sy = 0f; var n = 0
        for (y in 0 until l.h) for (x in 0 until l.w) if (at(l, x, y) < 64) { sx += x; sy += y; n++ }
        assertTrue("검은 칸이 없어요", n > 0)
        return Pair(sx / n, sy / n)
    }

    private val mark = Span(-0.30f, -0.10f, -0.35f, -0.25f) // 갤럭시 모델 줄 근처
    private val markCentre = Pair((-0.20f - (-0.95f)) * 100f, (-0.30f - (-0.66f)) * 100f) // 자른 그림 안의 가운데(75, 36)

    @Test
    fun cropIsUpright() {
        val axis = Axis(150f, 220f, 250f, 220f)
        val up = upright(420, 320, axis, mark)
        val crop = labelCrop(LumaSource.of(up), axis, TextWindows.GALAXY, px)
        assertEquals(155, crop.w) // 자르는 칸 u −0.95 ~ +0.60(0.0.15) × 100px
        assertEquals(66, crop.h)
        val (cx, cy) = darkCentre(crop)
        assertEquals(markCentre.first, cx, 1.5f)
        assertEquals(markCentre.second, cy, 1.5f)
        assertTrue(at(crop, 10, 5) > 200)
        for (rot in listOf(90, 180, 270)) {
            val (bytes, sw, sh) = sensor(up, rot)
            val src = LumaSource(ByteBuffer.wrap(bytes), sw, sw, sh, rot)
            val turned = labelCrop(src, axis, TextWindows.GALAXY, px)
            val (tx, ty) = darkCentre(turned)
            assertEquals("회전 $rot", markCentre.first, tx, 1.5f)
            assertEquals("회전 $rot", markCentre.second, ty, 1.5f)
        }
    }

    @Test
    fun cropFollowsTiltedAxis() {
        val rad = Math.toRadians(30.0)
        val c = Pair(220f, 200f)
        val dx = (cos(rad) * 50).toFloat()
        val dy = (sin(rad) * 50).toFloat()
        val axis = Axis(c.first - dx, c.second - dy, c.first + dx, c.second + dy)
        val crop = labelCrop(LumaSource.of(upright(440, 400, axis, mark)), axis, TextWindows.GALAXY, px)
        val (cx, cy) = darkCentre(crop)
        assertEquals(markCentre.first, cx, 1.5f)
        assertEquals(markCentre.second, cy, 1.5f)
    }

    @Test
    fun cropOutsideIsWhite() {
        val axis = Axis(10f, 30f, 110f, 30f) // 라벨 칸 왼쪽 위가 영상 밖
        val crop = labelCrop(LumaSource.of(upright(300, 200, axis, mark)), axis, TextWindows.GALAXY, px)
        assertEquals(255, at(crop, 0, 0))
    }

    @Test
    fun darkBackgroundInverted() {
        val w = 120; val h = 60
        val bytes = ByteArray(w * h) { i -> (if (i % 7 == 0) 230 else 20).toByte() } // 검은 바탕 흰 글씨
        val dark = Luma(w, h, bytes)
        assertTrue(dark.darkBackground())
        assertFalse(Luma(w, h, ByteArray(w * h) { i -> (if (i % 7 == 0) 20 else 230).toByte() }).darkBackground())
        val axis = Axis(40f, 50f, 80f, 50f)
        val img = Luma(200, 100, ByteArray(200 * 100) { i -> (if (i % 7 == 0) 230 else 20).toByte() })
        val crop = labelCrop(LumaSource.of(img), axis, TextWindows.GALAXY, 40f)
        // 뒤집혀서 바탕이 밝아요(영상 밖의 흰 칸도 뒤집히지 않게 바탕을 보고 정해요)
        assertTrue(crop.median() > 128)
    }

    @Test
    fun textAxisPicksUpperOfTwo() {
        val a17 = FakeLabel.A17
        val upper = labelBar(a17, "CODE_128", 500f, 600f, len = 300f)
        val lower = labelBar(a17, "CODE_128", 500f, 642f, len = 300f) // 0.14 L 아래
        val got = textAxis(listOf(lower, upper), "1112223")
        assertNotNull(got)
        assertEquals(600f, got!!.cy, 0.1f)
        // 라벨이 거꾸로(180°)면 화면 아래쪽이 라벨 위쪽이에요
        val upsideUpper = labelBar(a17, "CODE_128", 500f, 642f, deg = 180f)
        val upsideLower = labelBar(a17, "CODE_128", 500f, 600f, deg = 180f)
        assertEquals(642f, textAxis(listOf(upsideLower, upsideUpper), "1112223")!!.cy, 0.1f)
    }

    @Test
    fun textAxisIgnoresDataMatrix() {
        val dm = labelBar(FakeLabel.DM, "DATA_MATRIX", 500f, 600f)
        assertNull(textAxis(listOf(dm), "1112223"))
        assertNull(textAxis(listOf(labelBar(FakeLabel.A17, "CODE_128", 500f, 600f)), "7778889"))
    }

    @Test
    fun neighbourLinesOutside() {
        fun at(u: Float, v: Float, text: String) =
            PixelLine(text, (u - TextWindows.GALAXY.crop.u0) * px, (v - TextWindows.GALAXY.crop.v0) * px)
        // 0.0.15: 줄 칸의 오른쪽 끝이 +0.55 L(그 밖의 옆 글씨는 버려요), 위쪽 끝이 −0.52 L(위 박스의 색·용량·번호 글씨 줄은 v −0.39 ~ −0.64에 있어요)
        val got = linesIn(
            TextWindows.GALAXY,
            listOf(
                at(-0.27f, -0.28f, "SM-A175NZAAKOC"),
                at(-0.27f, -0.63f, "SM-A175NZKAKOC"),
                at(0.58f, -0.20f, "옆 글씨"),
                at(-0.27f, -0.56f, "위 박스 줄"),
            ),
            px,
        )
        assertEquals(listOf("SM-A175NZAAKOC"), got.map { it.text })
        assertEquals(-0.27f, got[0].u, 0.01f)
        assertEquals(-0.28f, got[0].v, 0.01f)
    }

    @Test
    fun galaxyWindowKeepsOwnRows() {
        // 폴드8 두 줄 라벨: 모델 줄 오른쪽 끝의 용량(u +0.34, 옆 QR이 글자로 붙음)까지 세 줄 모두 줄 칸 안이에요(0.0.14: 용량 줄이 빠져요)
        assertEquals(
            listOf("SM-F971NZKPKOD", "(256GB) D", "자가유통용 / 그라파이트 제조연월 : 202609"),
            linesIn(TextWindows.GALAXY, FakeTextReader.FOLD8_GRAPHITE).map { it.text },
        )
        // S26 세 줄 라벨도 세 줄 모두
        assertEquals(
            listOf("SM-S942NZVEKOD", "자가유통용 / 코발트 바이울렛", "제프연 202611 (256GB)"),
            linesIn(TextWindows.GALAXY, FakeTextReader.S26_VIOLET_NEAR).map { it.text },
        )
        // 위쪽을 좁혀도 가장 위에 있을 수 있는 이 박스 모델 줄(통신사 라벨, v −0.45)은 남아요
        val top = listOf(FakeTextReader.at(TextWindows.GALAXY, -0.34f, -0.45f, "SM-S942NZVEKOD"))
        assertEquals(listOf("SM-S942NZVEKOD"), linesIn(TextWindows.GALAXY, top).map { it.text })
    }

    @Test
    fun galaxyCropSize() {
        // 글씨 엔진에 넘기는 그림(1 L = 640px): 오른쪽 끝을 +0.60 L로 넓혀서 가로 992px, 세로는 그대로 422px(0.0.14: 896 × 422)
        val axis = Axis(150f, 220f, 250f, 220f)
        val white = Luma(420, 320, ByteArray(420 * 320) { 240.toByte() })
        val crop = labelCrop(LumaSource.of(white), axis, TextWindows.GALAXY)
        assertEquals(992, crop.w)
        assertEquals(422, crop.h)
    }

    @Test
    fun windowInFrameFalseAtEdge() {
        assertTrue(windowInFrame(Axis(400f, 600f, 700f, 600f), TextWindows.GALAXY, 1000, 1000))
        assertFalse(windowInFrame(Axis(400f, 50f, 700f, 50f), TextWindows.GALAXY, 1000, 1000)) // 라벨 글씨가 영상 위로 나갔어요
        assertTrue(abs(TextWindows.IPHONE.lines.v1 - (-0.30f)) < 1e-6f)
    }

    @Test
    fun windowCornersMustBeInFrame() {
        // 줄 칸의 네 귀퉁이가 모두 영상 안이어야 읽어요(설계 점검 2.6): 가운데만 안이면 잘린 글씨를 더 짧은 색 이름으로 읽을 수 있어요
        val g = TextWindows.GALAXY
        assertTrue(windowInFrame(Axis(400f, 600f, 700f, 600f), g, 1000, 1000))
        assertFalse(windowInFrame(Axis(50f, 600f, 350f, 600f), g, 1000, 1000)) // 왼쪽 귀퉁이가 밖(가운데는 안)
        assertFalse(windowInFrame(Axis(400f, 150f, 700f, 150f), g, 1000, 1000)) // 위 귀퉁이가 밖
        assertFalse(windowInFrame(Axis(400f, 600f, 700f, 600f), g, 620, 1000)) // 오른쪽 귀퉁이가 밖
        // 거꾸로 선 바코드(줄 칸이 영상에서 바코드 아래쪽)
        assertTrue(windowInFrame(Axis(700f, 400f, 400f, 400f), g, 1000, 1000))
        assertFalse(windowInFrame(Axis(700f, 850f, 400f, 850f), g, 1000, 1000)) // 아래 귀퉁이가 밖
    }

    @Test
    fun iphoneReadsWhenLineCentreInFrame() {
        // 0.1.0 시험: 아이폰 칸(바코드 길이의 2.8배)은 가까이 찍으면 귀퉁이가 나가서 아예 안 읽혔어요. 아이폰 줄은 앞(Phone)과 끝(용량 단위)이 다 있어야
        // 표가 되니 잘린 줄이 다른 이름이 되지 않아요: 줄 칸 가운데가 영상 안이면 읽어요(밖은 흰색). 갤럭시는 그대로 네 귀퉁이 다예요.
        val axis = Axis(400f, 600f, 700f, 600f) // 길이 300, 줄 칸 u -0.60 ~ 1.40 → x 370 ~ 970, 가운데 x 670
        assertTrue(textInFrame("아이폰", axis, TextWindows.IPHONE, 1000, 1000))
        assertFalse(windowInFrame(axis, TextWindows.IPHONE, 700, 1000))
        assertTrue(textInFrame("아이폰", axis, TextWindows.IPHONE, 700, 1000))   // 오른쪽 귀퉁이만 밖
        assertFalse(textInFrame("아이폰", axis, TextWindows.IPHONE, 600, 1000))  // 가운데도 밖
        assertFalse(textInFrame("아이폰", Axis(400f, 100f, 700f, 100f), TextWindows.IPHONE, 1000, 1000)) // 줄이 영상 위로 나갔어요
        assertFalse(textInFrame("갤럭시", axis, TextWindows.GALAXY, 620, 1000)) // 갤럭시는 귀퉁이 하나만 밖이어도 막혀요
        assertTrue(textInFrame("갤럭시", axis, TextWindows.GALAXY, 1000, 1000))
    }

    // ---- 0.1.0 시험5(매장 20대 중 13대): 네모 코드만 읽힌 박스 4대, 가까이 대서 라벨 왼쪽이 잘린 박스 2대 ----

    @Test
    fun matrixAxisFromGalaxyDataMatrix() {
        // 매장 라벨에서 잰 자리: 네모 코드 가운데는 번호 줄 바코드 가운데에서 u +0.84 ~ +0.85, v 0 ~ +0.22, 크기 0.092 ~ 0.098 L
        val dm = labelBar(FakeLabel.DM, "DATA_MATRIX", 950f, 700f, len = 57f) // 너비 57px → L 600
        val a = matrixAxis(listOf(dm), "1112223")!!
        assertEquals(600f, a.length, 1f)
        assertEquals(950f - 0.845f * 600f, a.cx, 1f)
        assertEquals(700f - 0.11f * 600f, a.cy, 1f)
        // 네모 코드가 돌아가 있으면 라벨도 같이 돌아가 있어요(아래를 향한 방향: u는 아래, v는 왼쪽)
        val turned = matrixAxis(listOf(labelBar(FakeLabel.DM, "DATA_MATRIX", 950f, 700f, len = 57f, deg = 90f)), "1112223")!!
        assertEquals(950f + 0.11f * 600f, turned.cx, 1f)
        assertEquals(700f - 0.845f * 600f, turned.cy, 1f)
        assertNull(matrixAxis(listOf(labelBar(FakeLabel.A17, "CODE_128", 500f, 600f)), "1112223")) // 줄 바코드는 아니에요
        assertNull(matrixAxis(listOf(dm), "7778889"))
    }

    @Test
    fun textTargetGalaxyCloserIsPartial() {
        val full = textTarget(listOf(labelBar(FakeLabel.A17, "CODE_128", 550f, 600f, len = 300f)), "1112223", "갤럭시", 1000, 1000)!!
        assertFalse(full.partial)
        assertFalse(full.matrix)
        assertEquals(TextWindows.GALAXY, full.win)
        // 가까이 대서 줄 칸 왼쪽이 영상 밖(가운데는 안): 읽되 조금 잘린 읽기예요
        val close = textTarget(listOf(labelBar(FakeLabel.A17, "CODE_128", 380f, 600f, len = 700f)), "1112223", "갤럭시", 1000, 1000)!!
        assertTrue(close.partial)
        assertFalse(close.matrix)
        // 줄 칸 가운데도 밖이면 못 읽어요
        assertNull(textTarget(listOf(labelBar(FakeLabel.A17, "CODE_128", 550f, 60f, len = 300f)), "1112223", "갤럭시", 1000, 1000))
        // 아이폰은 그대로(줄 칸 가운데가 안이면 잘린 읽기가 아니에요)
        val ip = textTarget(listOf(labelBar(FakeLabel.IPHONE_A, "CODE_128", 550f, 600f, len = 300f)), "QW3RT5YU8P", "아이폰", 700, 1000)!!
        assertFalse(ip.partial)
        assertEquals(TextWindows.IPHONE, ip.win)
    }

    @Test
    fun textTargetDataMatrixOnlyUsesMatrixWindow() {
        val dm = labelBar(FakeLabel.DM, "DATA_MATRIX", 800f, 700f, len = 57f)
        val t = textTarget(listOf(dm), "1112223", "갤럭시", 1000, 1000)!!
        assertTrue(t.matrix)
        assertEquals(TextWindows.GALAXY_MATRIX, t.win)
        // 줄 바코드도 보이면 그것을 써요
        val both = textTarget(listOf(dm, labelBar(FakeLabel.A17, "CODE_128", 550f, 600f, len = 300f)), "1112223", "갤럭시", 1000, 1000)!!
        assertFalse(both.matrix)
        assertEquals(TextWindows.GALAXY, both.win)
        // 네모 코드 칸 가운데가 영상 밖이면 못 읽어요
        assertNull(textTarget(listOf(labelBar(FakeLabel.DM, "DATA_MATRIX", 800f, 20f, len = 57f)), "1112223", "갤럭시", 1000, 1000))
    }

    @Test
    fun numberInTextAllowsLetterDigitMixups() {
        fun l(t: String) = TextLine(t, 0f, -0.3f)
        assertTrue(numberInText(listOf(l("SM-F976NZWPKOD"), l("CTKSM1125653")), "1125653"))
        assertTrue(numberInText(listOf(l("CTKSM 1I25653")), "1125653"))  // 빈칸, 1이 I
        assertTrue(numberInText(listOf(l("CTKSMl12S6S3")), "1125653"))    // 1이 l, 5가 S
        assertFalse(numberInText(listOf(l("CTKSM1125654")), "1125653"))
        assertFalse(numberInText(listOf(l("제조연월 : 202609")), "1125653"))
    }

    // ── 완성본: 네모 코드로만 읽힌 갤럭시 번호의 줄 바코드를 다시 읽기 ──

    @Test
    fun rescueScaleDoublesUpToACap() {
        assertEquals(400f, rescuePxPerL(200f), 0.01f)
        assertEquals(RESCUE_MAX_PX_PER_L, rescuePxPerL(500f), 0.01f)
    }

    @Test
    fun barcodeCropKeepsADarkBackgroundAsItIs() {
        // 검은 바탕 흰 바코드(S947N)는 바코드 엔진이 스스로 뒤집어 읽어요. 글씨용 자르기처럼 뒤집어 넘기면 안 돼요
        val axis = Axis(100f, 150f, 300f, 150f) // L = 200
        val white = upright(400, 300, axis, Span(-0.30f, 0.30f, -0.10f, 0.10f)) // 가운데만 검정(칸의 5분의 1쯤)
        val dark = Luma(white.w, white.h, ByteArray(white.px.size) { i -> if ((white.px[i].toInt() and 0xFF) < 64) 235.toByte() else 20.toByte() })
        val win = TextWindow(RESCUE_SPAN, RESCUE_SPAN)
        val text = labelCrop(LumaSource.of(dark), axis, win, 100f)
        val bars = labelCrop(LumaSource.of(dark), axis, win, 100f, fixDark = false)
        assertEquals(130, bars.w)
        assertEquals(50, bars.h)
        assertTrue("글씨용은 뒤집어서 바탕이 밝아요", at(text, 5, 5) > 200)
        assertEquals("바코드용은 그대로(바탕)", 20, at(bars, 5, 5))
        assertEquals("바코드용은 그대로(가운데 밝은 칸)", 235, at(bars, bars.w / 2, bars.h / 2))
    }

    @Test
    fun rescuedMapsCropReadsBackToTheFrame() {
        // 다시 읽는 칸에서 읽힌 줄 바코드의 자리를 영상 좌표로: 칸 한가운데(u 0, v 0)는 기준 가운데, 칸의 가로는 기준 방향
        val axis = Axis(300f, 400f, 300f, 600f) // 세로로 선 라벨(아래쪽이 u+), L = 200
        val pxPerL = rescuePxPerL(axis.length) // 400
        val line = FakeLabel.galaxy("CTKSM1112223")
        val w = (RESCUE_SPAN.u1 - RESCUE_SPAN.u0) * pxPerL
        val h = (RESCUE_SPAN.v1 - RESCUE_SPAN.v0) * pxPerL
        val inCrop = labelBar(line, "CODE_128", w / 2f, h / 2f, len = pxPerL) // 자른 그림 가운데에 가로로, 길이 1 L
        val back = rescued(listOf(inCrop), axis, "1112223", pxPerL, tMs = 77).single()
        assertEquals(line, back.raw)
        assertEquals("CODE_128", back.format)
        assertEquals(77L, back.tMs)
        val a = back.axis!!
        assertEquals(300f, a.x0, 0.5f)
        assertEquals(400f, a.y0, 0.5f)
        assertEquals(300f, a.x1, 0.5f)
        assertEquals(600f, a.y1, 0.5f)
        // 상자는 옮긴 네 귀퉁이를 감싸요(자른 그림의 ±10px = 영상의 ±5px)
        assertEquals(295f, back.box.l, 0.6f)
        assertEquals(305f, back.box.r, 0.6f)
        assertEquals(395f, back.box.t, 0.6f)
        assertEquals(605f, back.box.b, 0.6f)
        // 옮긴 읽기는 그 번호의 글씨 칸 기준과 모델 코드로 바로 쓸 수 있어요
        assertEquals("CTKSM", codeOf(listOf(back), "1112223"))
        assertNotNull(textAxis(listOf(back), "1112223"))
    }

    @Test
    fun rescuedKeepsOnlyThatNumbersLineBarcode() {
        val axis = Axis(100f, 300f, 500f, 300f)
        val pxPerL = rescuePxPerL(axis.length)
        val mine = labelBar(FakeLabel.galaxy("CTKSM1112223"), "CODE_128", 300f, 100f)
        val other = labelBar(FakeLabel.galaxy("CTKSM7778889"), "CODE_128", 300f, 150f) // 옆 박스의 줄 바코드
        val square = labelBar(FakeLabel.DM, "DATA_MATRIX", 600f, 120f, len = 40f) // 네모 코드는 이미 읽힌 것
        val ean = labelBar(FakeLabel.EAN_A, "EAN_13", 300f, 50f)
        val good = FakeLabel.check43("CTKSM1112223")
        val broken = labelBar("CTKSM1112223" + (if (good == 'X') 'Y' else 'X'), "CODE_128", 300f, 100f) // 검사 글자가 틀린 읽기
        assertEquals(listOf(mine.raw), rescued(listOf(other, square, ean, broken, mine), axis, "1112223", pxPerL, 0).map { it.raw })
        assertTrue(rescued(listOf(other, square, ean, broken), axis, "1112223", pxPerL, 0).isEmpty())
    }
}
