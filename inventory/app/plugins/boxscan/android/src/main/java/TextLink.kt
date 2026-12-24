package kr.goodphone.boxscan

import java.nio.ByteBuffer
import kotlin.math.floor
import kotlin.math.roundToInt

/** 번호 바코드 기준 칸: u [u0, u1] × v [v0, v1] (단위 L = 번호 줄 바코드 길이, 가운데가 0, v는 아래쪽). */
data class Span(val u0: Float, val u1: Float, val v0: Float, val v1: Float) {
    fun contains(u: Float, v: Float): Boolean = u in u0..u1 && v in v0..v1
}

/** 라벨 글씨 칸: [crop] = 잘라서 글씨 엔진에 넘기는 칸, [lines] = 읽힌 줄 가운데가 이 안이어야 그 라벨의 글씨예요. */
data class TextWindow(val crop: Span, val lines: Span)

/**
 * 브랜드별 라벨 글씨 칸. 사장님 라벨 사진에서 잰 글씨 자리를 넉넉히 감싸고, 쌓인 박스·옆 박스의 글씨는 줄 칸 밖에 두었어요.
 * - 아이폰(0.0.14, 사진 4장): 글씨 줄 가운데 u +0.27 ~ +0.30, v −0.46 ~ −0.47.
 * - 갤럭시(0.0.15에 사진 9장으로 다시 잰 값. 번호 줄 바코드의 길이가 박스마다 달라서 L로 잰 자리도 박스마다 달라요):
 *   모델 줄 가운데 v −0.15 ~ −0.33(통신사 라벨은 −0.45까지), 폴드8의 용량은 모델 줄 오른쪽 끝 u +0.18 ~ +0.34(옆 QR이 글자로 붙으면 더 오른쪽).
 *   쌓인 박스 사이는 0.44 ~ 0.55 L이라서 위 박스의 모델 줄은 v −0.59보다 위에 있어요(−0.15 − 0.44. 다시 읽은 사진에서는 −0.62 ~ −0.64).
 *   그래서 0.0.14 칸(자르는 칸 오른쪽 끝 +0.45 · 줄 칸 오른쪽 끝 +0.30, 위쪽 끝 −0.60)에서 오른쪽은 넓히고 줄 칸의 위쪽은 좁혔어요:
 *   줄 칸의 위쪽 끝 −0.52는 이 박스의 모델 줄(−0.45보다 아래)과 위 박스의 모델 줄(−0.59보다 위) 사이예요.
 *   위 박스의 색·용량 줄(v −0.39 ~ −0.64)은 그래도 줄 칸에 들어올 수 있어서, 글씨 풀기([LabelParse])가 모델 줄의 자리로 한 번 더 걸러요.
 */
object TextWindows {
    val GALAXY = TextWindow(Span(-0.95f, 0.60f, -0.66f, 0.00f), Span(-0.80f, 0.55f, -0.52f, -0.04f))
    val IPHONE = TextWindow(Span(-1.10f, 1.70f, -0.66f, -0.24f), Span(-0.60f, 1.40f, -0.62f, -0.30f))

    /**
     * 네모 코드(데이터매트릭스)로만 읽힌 갤럭시 번호의 칸(0.1.0 시험5, [matrixAxis]): 네모 코드에서 어림한 번호 줄 바코드 자리가 라벨 종류마다
     * v 0 ~ +0.22만큼 달라서 [GALAXY]를 위아래로 0.12 L, 옆으로 0.05 L 넓혔어요. 옆 박스 글씨가 들어올 수 있어서 글씨에 그 번호가 있어야 받아요([parseTarget]).
     */
    val GALAXY_MATRIX = TextWindow(Span(-1.00f, 0.65f, -0.78f, 0.12f), Span(-0.85f, 0.60f, -0.64f, 0.08f))
    fun of(brand: String): TextWindow? = when (brand) {
        "갤럭시" -> GALAXY
        "아이폰" -> IPHONE
        else -> null
    }
}

/** 잘라 넘길 때 번호 바코드 길이 1 L의 픽셀 수(갤럭시 글씨 높이 0.04 ~ 0.05 L → 26 ~ 32px). */
const val TEXT_PX_PER_L = 640f

/**
 * 밝기 원본: 카메라 영상(센서 방향, [rotation]도 돌려야 바로 서요)이나 사진(바로 선 것, rotation 0).
 * [buf]의 현재 위치부터 한 줄에 [rowStride]바이트, 가로 [w] × 세로 [h]. 읽기만 해요.
 */
class LumaSource(buf: ByteBuffer, private val rowStride: Int, val w: Int, val h: Int, rotation: Int) {
    private val data = buf.duplicate()
    private val base = buf.position()
    private val rot = ((rotation % 360) + 360) % 360

    /** 바로 선 좌표 ([x], [y])의 밝기(두 줄 섞기). 영상 밖이면 -1. */
    fun at(x: Float, y: Float): Int {
        val sx: Float
        val sy: Float
        when (rot) { // uprightPoint의 거꾸로
            90 -> { sx = y; sy = h - x }
            180 -> { sx = w - x; sy = h - y }
            270 -> { sx = w - y; sy = x }
            else -> { sx = x; sy = y }
        }
        if (sx < 0f || sy < 0f || sx >= w || sy >= h) return -1
        val fx = sx - 0.5f
        val fy = sy - 0.5f
        val x0 = floor(fx).toInt()
        val y0 = floor(fy).toInt()
        val ax = fx - x0
        val ay = fy - y0
        val xa = x0.coerceIn(0, w - 1)
        val xb = (x0 + 1).coerceIn(0, w - 1)
        val ya = y0.coerceIn(0, h - 1)
        val yb = (y0 + 1).coerceIn(0, h - 1)
        val p00 = px(xa, ya)
        val p10 = px(xb, ya)
        val p01 = px(xa, yb)
        val p11 = px(xb, yb)
        val top = p00 + (p10 - p00) * ax
        val bottom = p01 + (p11 - p01) * ax
        return (top + (bottom - top) * ay).roundToInt().coerceIn(0, 255)
    }

    private fun px(x: Int, y: Int): Int = data.get(base + y * rowStride + x).toInt() and 0xFF

    companion object {
        fun of(l: Luma): LumaSource = LumaSource(ByteBuffer.wrap(l.px), l.w, l.w, l.h, 0)
    }
}

/** 바탕이 어두운지(검은 바탕 흰 글씨, 갤럭시 S947N): 가운데 밝기(50%)가 어두운 끝(5%)에 더 가까우면. */
fun Luma.darkBackground(): Boolean {
    val hist = IntArray(256)
    for (b in px) hist[b.toInt() and 0xFF]++
    return darkByHistogram(hist, px.size)
}

private fun darkByHistogram(hist: IntArray, n: Int): Boolean {
    if (n == 0) return false
    fun pct(p: Double): Int {
        val target = (n * p).toInt().coerceAtMost(n - 1)
        var seen = 0
        for (i in 0..255) {
            seen += hist[i]
            if (seen > target) return i
        }
        return 255
    }
    val p5 = pct(0.05)
    val p50 = pct(0.50)
    val p95 = pct(0.95)
    return p50 - p5 < p95 - p50
}

/**
 * 번호 줄 바코드의 방향([axis], 바로 선 좌표)으로 라벨 글씨 칸([win]의 crop)을 바로 세워 잘라요(1 L = [pxPerL]px, 회색조).
 * 영상 밖은 흰색(255). 바탕이 어두우면(영상 안의 칸으로 봐요) 밝기를 뒤집어 흰 바탕 검은 글씨로 넘겨요.
 * 바코드 엔진에 넘길 그림은 뒤집지 않아요([fixDark] = false. 그대로 먼저 읽고, 안 읽히면 부른 쪽이 뒤집어서 한 번 더 읽어요).
 */
fun labelCrop(src: LumaSource, axis: Axis, win: TextWindow, pxPerL: Float = TEXT_PX_PER_L, fixDark: Boolean = true): Luma {
    val c = win.crop
    val cw = ((c.u1 - c.u0) * pxPerL).roundToInt().coerceAtLeast(1)
    val ch = ((c.v1 - c.v0) * pxPerL).roundToInt().coerceAtLeast(1)
    val l = axis.length
    val ux = (axis.x1 - axis.x0) / l
    val uy = (axis.y1 - axis.y0) / l
    val out = ByteArray(cw * ch)
    val inside = BooleanArray(cw * ch)
    val hist = IntArray(256)
    var n = 0
    for (j in 0 until ch) {
        val v = c.v0 + (j + 0.5f) / pxPerL
        for (i in 0 until cw) {
            val u = c.u0 + (i + 0.5f) / pxPerL
            val x = axis.cx + l * (u * ux - v * uy)
            val y = axis.cy + l * (u * uy + v * ux)
            val p = src.at(x, y)
            val k = j * cw + i
            if (p < 0) {
                out[k] = 255.toByte()
            } else {
                out[k] = p.toByte()
                inside[k] = true
                hist[p]++
                n++
            }
        }
    }
    if (fixDark && darkByHistogram(hist, n)) {
        for (k in out.indices) if (inside[k]) out[k] = (255 - (out[k].toInt() and 0xFF)).toByte()
    }
    return Luma(cw, ch, out)
}

/**
 * 그 번호의 글씨 칸 기준이 될 바코드 방향: 방향을 아는 번호 바코드(데이터매트릭스 빼고).
 * 같은 번호의 줄 바코드가 둘이면(갤럭시 통신사 박스, 0.14 L 위아래) 라벨 위쪽(v가 작은 쪽)의 것. 없으면 null.
 */
fun textAxis(reads: List<RawRead>, number: String): Axis? {
    val mine = reads.filter { r ->
        r.format != "DATA_MATRIX" && (r.axis?.length ?: 0f) > 1f && phoneNumberOf(r.raw, r.format)?.second == number
    }.mapNotNull { it.axis }
    if (mine.isEmpty()) return null
    val first = mine[0]
    val l = first.length
    val ux = (first.x1 - first.x0) / l
    val uy = (first.y1 - first.y0) / l
    return mine.minByOrNull { a -> -(a.cx - first.cx) * uy + (a.cy - first.cy) * ux }
}

/**
 * 그 번호의 줄 칸 네 귀퉁이가 모두 영상(바로 선 [w] × [h]) 안인지(0.0.14 설계 점검 2.6).
 * 하나라도 밖이면 글씨가 잘려서(잘린 낱말을 더 짧은 색 이름으로 읽을 수 있어요) 읽지 않아요.
 * 갤럭시 규칙이에요. 아이폰은 [textInFrame](줄 칸 가운데, 0.1.0).
 */
fun windowInFrame(axis: Axis, win: TextWindow, w: Int, h: Int): Boolean {
    val l = axis.length
    val ux = (axis.x1 - axis.x0) / l
    val uy = (axis.y1 - axis.y0) / l
    for (u in floatArrayOf(win.lines.u0, win.lines.u1)) {
        for (v in floatArrayOf(win.lines.v0, win.lines.v1)) {
            val x = axis.cx + l * (u * ux - v * uy)
            val y = axis.cy + l * (u * uy + v * ux)
            if (x < 0f || y < 0f || x >= w || y >= h) return false
        }
    }
    return true
}

/**
 * 그 번호의 라벨 글씨를 읽어도 되는지(줄 칸이 영상 안인지). 갤럭시는 [windowInFrame](네 귀퉁이 다) 그대로예요.
 * 아이폰은 줄 칸 가운데 점이 영상 안이면 읽어요(0.1.0 시험: 아이폰 칸은 바코드 길이의 2.8배라 가까이 찍으면 귀퉁이가 나가서 아예 안 읽혔어요).
 * 아이폰 줄은 앞(`Phone`)과 끝(용량 단위)이 다 있어야 표가 되니 잘린 줄이 다른 이름이 되지 않아요. 영상 밖은 [labelCrop]이 흰색으로 채워요.
 */
fun textInFrame(brand: String, axis: Axis, win: TextWindow, w: Int, h: Int): Boolean {
    if (brand != "아이폰") return windowInFrame(axis, win, w, h)
    val l = axis.length
    val ux = (axis.x1 - axis.x0) / l
    val uy = (axis.y1 - axis.y0) / l
    val u = (win.lines.u0 + win.lines.u1) / 2f
    val v = (win.lines.v0 + win.lines.v1) / 2f
    val x = axis.cx + l * (u * ux - v * uy)
    val y = axis.cy + l * (u * uy + v * ux)
    return x >= 0f && y >= 0f && x < w && y < h
}

/** 그 번호의 갤럭시 모델 코드(번호 줄 바코드에 든 것, [ModelLink.samsungCode]). 라벨 SKU와 맞는지 보는 데 써요. 없으면 null. */
fun codeOf(reads: List<RawRead>, number: String): String? = reads.firstNotNullOfOrNull { r ->
    if (phoneNumberOf(r.raw, r.format)?.second == number) ModelLink.samsungCode(r.raw, r.format) else null
}

/** 글씨 엔진이 읽은 줄 하나: 글과 자른 그림 안의 가운데 점(픽셀). */
data class PixelLine(val text: String, val cx: Float, val cy: Float)

/** 자른 그림의 줄 → 번호 바코드 기준 u·v. 줄 칸([win]의 lines) 안의 것만 남겨요(쌓인 박스·옆 박스의 글씨를 버려요). */
fun linesIn(win: TextWindow, lines: List<PixelLine>, pxPerL: Float = TEXT_PX_PER_L): List<TextLine> =
    lines.map { TextLine(it.text, win.crop.u0 + it.cx / pxPerL, win.crop.v0 + it.cy / pxPerL) }
        .filter { win.lines.contains(it.u, it.v) && it.text.isNotBlank() }

/** 매장 라벨(0.1.0 시험5)에서 잰 네모 코드 자리: 가운데는 번호 줄 바코드 가운데에서 u [MATRIX_U], v [MATRIX_V](라벨 종류마다 0 ~ +0.22의 가운데), 너비는 [MATRIX_SIZE] L. */
const val MATRIX_U = 0.845f
const val MATRIX_V = 0.11f
const val MATRIX_SIZE = 0.095f

/**
 * 네모 코드(데이터매트릭스)로만 읽힌 갤럭시 번호의 글씨 칸 기준(0.1.0 시험5: 매장 20대 가운데 4대가 네모 코드만 읽혀서 라벨 글씨를 아예 안 읽었어요).
 * 엔진이 준 네모 코드의 방향(그 코드 자신의 왼쪽 → 오른쪽)이 라벨의 방향이고, 너비로 L을 어림해서 번호 줄 바코드가 있을 자리를 만들어요. 없으면 null.
 */
fun matrixAxis(reads: List<RawRead>, number: String): Axis? {
    val a = reads.firstOrNull { r ->
        r.format == "DATA_MATRIX" && (r.axis?.length ?: 0f) > 1f && phoneNumberOf(r.raw, r.format) == Pair("갤럭시", number)
    }?.axis ?: return null
    val d = a.length
    val ux = (a.x1 - a.x0) / d
    val uy = (a.y1 - a.y0) / d
    val l = d / MATRIX_SIZE
    // 네모 코드 가운데 = 바코드 가운데 + l × (u 방향 × MATRIX_U + v 방향 × MATRIX_V), v 방향은 (-uy, ux)
    val cx = a.cx - l * (MATRIX_U * ux - MATRIX_V * uy)
    val cy = a.cy - l * (MATRIX_U * uy + MATRIX_V * ux)
    return Axis(cx - l / 2f * ux, cy - l / 2f * uy, cx + l / 2f * ux, cy + l / 2f * uy)
}

/**
 * 번호 하나의 라벨 글씨를 읽을 칸(0.1.0 시험5): 기준 [axis], 칸 [win], 갤럭시 줄 칸이 영상 밖으로 조금 나갔는지([partial]),
 * 네모 코드로 찾은 칸인지([matrix]).
 */
data class TextTarget(val axis: Axis, val win: TextWindow, val partial: Boolean, val matrix: Boolean)

/** 줄 칸 가운데 점이 영상(바로 선 [w] × [h]) 안인지. */
private fun centreInFrame(axis: Axis, win: TextWindow, w: Int, h: Int): Boolean {
    val l = axis.length
    val ux = (axis.x1 - axis.x0) / l
    val uy = (axis.y1 - axis.y0) / l
    val u = (win.lines.u0 + win.lines.u1) / 2f
    val v = (win.lines.v0 + win.lines.v1) / 2f
    val x = axis.cx + l * (u * ux - v * uy)
    val y = axis.cy + l * (u * uy + v * ux)
    return x >= 0f && y >= 0f && x < w && y < h
}

/**
 * 그 번호의 라벨 글씨를 읽을 칸(0.1.0 시험5). 못 읽으면 null.
 * - 번호 줄 바코드가 보이면 그 방향으로([textAxis]). 아이폰은 [textInFrame] 그대로. 갤럭시는 줄 칸 네 귀퉁이가 다 안이면 그대로,
 *   가운데만 안이면 조금 잘린 읽기([TextTarget.partial]. 매장에서 가까이 대서 라벨 왼쪽이 화면 밖이던 2대): 표 모델만 받고 의심은 세지 않아요([LabelParse.parse]).
 * - 갤럭시 번호가 네모 코드로만 읽혔으면 [matrixAxis]와 [TextWindows.GALAXY_MATRIX]로(줄 칸 가운데가 영상 안일 때만).
 */
fun textTarget(reads: List<RawRead>, number: String, brand: String, w: Int, h: Int): TextTarget? {
    val win = TextWindows.of(brand) ?: return null
    val axis = textAxis(reads, number)
    if (axis != null) {
        if (brand != "갤럭시") return if (textInFrame(brand, axis, win, w, h)) TextTarget(axis, win, partial = false, matrix = false) else null
        if (windowInFrame(axis, win, w, h)) return TextTarget(axis, win, partial = false, matrix = false)
        return if (centreInFrame(axis, win, w, h)) TextTarget(axis, win, partial = true, matrix = false) else null
    }
    if (brand != "갤럭시") return null
    val m = matrixAxis(reads, number) ?: return null
    val mw = TextWindows.GALAXY_MATRIX
    if (!centreInFrame(m, mw, w, h)) return null
    return TextTarget(m, mw, partial = !windowInFrame(m, mw, w, h), matrix = true)
}

/** 글씨 줄들에 번호 [number]가 있는지(빈칸 빼고, 글씨 엔진이 숫자와 헷갈리는 글자 O·Q → 0, I·L·| → 1, S → 5, B → 8, Z → 2). */
fun numberInText(lines: List<TextLine>, number: String): Boolean = lines.any { l ->
    l.text.uppercase().filterNot { it.isWhitespace() }.map { c ->
        when (c) {
            'O', 'Q' -> '0'
            'I', 'L', '|' -> '1'
            'S' -> '5'
            'B' -> '8'
            'Z' -> '2'
            else -> c
        }
    }.joinToString("").contains(number)
}

/**
 * 읽은 줄 [lines](줄 칸 안)을 [t]에 맞게 풀어요(0.1.0 시험5). 조금 잘린 읽기는 [LabelParse.parse]의 partial로,
 * 네모 코드로 찾은 칸은 글씨에 그 번호가 있을 때만 받고 늘 한 표예요(옆 박스 라벨이 칸에 들어올 수 있어요).
 */
fun parseTarget(brand: String, number: String, t: TextTarget, lines: List<TextLine>?, code: String?): LabelText? {
    if (lines == null) return null
    if (t.matrix && !numberInText(lines, number)) return null
    val r = LabelParse.parse(brand, lines, code, partial = t.partial) ?: return null
    return if (t.matrix) r.copy(sure = false) else r
}

/**
 * 갤럭시 번호 줄 바코드가 이보다 짧게(영상 픽셀) 보이면 라벨 글씨를 읽지 않아요(완성본): 글씨 높이가 0.04 ~ 0.05 L이라 10픽셀도 안 돼서
 * 틀리게 읽은 표만 쌓이고 읽을 횟수를 다 써 버려요. 화면이 더 가까이 대라고 알려요.
 */
const val MIN_TEXT_L = 200f

// ── 완성본: 네모 코드(데이터매트릭스)로만 읽힌 갤럭시 번호의 줄 바코드 다시 읽기 ──

/**
 * 줄 바코드를 다시 찾는 칸([matrixAxis]로 어림한 번호 줄 바코드 기준): 줄 바코드가 1 L이고 양옆 빈자리와 어림 오차를 더해 옆으로 ±0.65 L,
 * 라벨 종류마다 v 0 ~ +0.22만큼 다르고 통신사 박스는 줄 바코드가 0.14 L 위아래로 둘이라 위아래 ±0.25 L.
 */
val RESCUE_SPAN = Span(-0.65f, 0.65f, -0.25f, 0.25f)

/** 다시 읽는 칸을 [labelCrop]에 넘길 모양(자르는 칸만 써요). */
val RESCUE_WINDOW = TextWindow(RESCUE_SPAN, RESCUE_SPAN)

/** 다시 읽을 그림의 크기 한도(1 L의 픽셀 수). */
const val RESCUE_MAX_PX_PER_L = 640f

/** 어림한 번호 줄 바코드 길이(영상 픽셀)가 이보다 짧으면 다시 읽지 않아요(줄 하나가 1픽셀도 안 돼서 키워도 안 읽혀요). */
const val RESCUE_MIN_L = 160f

/** 같은 번호는 이만큼(ms) 쉬었다가 다시 읽어 봐요. */
const val RESCUE_GAP_MS = 250L

/** 한 번호를 이만큼 다시 읽어 봐도 줄 바코드가 안 나오면 그만해요. */
const val RESCUE_MAX_TRIES = 30

/** 줄 바코드가 이만큼 읽혔으면(영상에서든 다시 읽기에서든) 그 번호는 더 하지 않아요: 모델 코드 표가 이미 있어요(한 번은 잘못 읽은 것일 수 있어서 두 번). */
const val RESCUE_SIGHTINGS = 2

/** 어림한 번호 줄 바코드의 끝이 영상 밖으로 이만큼(L)까지 나가 있어도 다시 읽어 봐요(어림이 그만큼 틀릴 수 있어요). 더 나가 있으면 안 해요(완성본 검토 S5). */
const val RESCUE_EDGE_SLACK = 0.1f

/** 어림한 번호 줄 바코드([matrixAxis])의 두 끝이 영상(바로 선 [w] × [h]) 안인지([RESCUE_EDGE_SLACK] L까지는 밖이어도 안으로 쳐요). */
fun lineInFrame(axis: Axis, w: Int, h: Int): Boolean {
    val slack = axis.length * RESCUE_EDGE_SLACK
    fun inside(x: Float, y: Float) = x >= -slack && y >= -slack && x <= w + slack && y <= h + slack
    return inside(axis.x0, axis.y0) && inside(axis.x1, axis.y1)
}

/** 다시 읽을 그림에서 1 L의 픽셀 수: 영상의 2배([readLabel]의 "2배"처럼), [RESCUE_MAX_PX_PER_L]까지. */
fun rescuePxPerL(l: Float): Float = minOf(2f * l, RESCUE_MAX_PX_PER_L)

/**
 * 다시 읽는 칸([axis] 기준 [RESCUE_SPAN]을 1 L = [pxPerL]px로 자른 그림)에서 읽은 [reads] 가운데 번호 [number]의 줄 바코드만 골라
 * 영상 좌표로 옮겨요([tMs] = 그 영상의 때). 다른 번호(옆 박스), 네모 코드(이미 읽힌 것), 검사 글자가 틀린 읽기는 버려요:
 * 다시 읽기는 번호를 새로 만들지 않고, 이미 읽힌 번호의 모델 코드(줄 바코드 앞 글자)와 글씨 칸 기준만 더해요.
 */
fun rescued(reads: List<RawRead>, axis: Axis, number: String, pxPerL: Float, tMs: Long): List<RawRead> {
    val l = axis.length
    if (l <= 0f || pxPerL <= 0f) return emptyList()
    val ux = (axis.x1 - axis.x0) / l
    val uy = (axis.y1 - axis.y0) / l
    val toFrame = { px: Float, py: Float ->
        val u = RESCUE_SPAN.u0 + px / pxPerL
        val v = RESCUE_SPAN.v0 + py / pxPerL
        Pair(axis.cx + l * (u * ux - v * uy), axis.cy + l * (u * uy + v * ux))
    }
    return reads.filter { it.format != "DATA_MATRIX" && phoneNumberOf(it.raw, it.format) == Pair("갤럭시", number) }
        .map { it.moved(toFrame).copy(tMs = tMs) }
}

/**
 * 줄 바코드 다시 읽기의 차례(완성본, 작업 스레드만 써요). 네모 코드로만 읽힌 갤럭시 박스는 번호는 알아도 모델 코드(줄 바코드 앞 글자)를 몰라서
 * 색·용량을 못 정해요(0.1.0 시험5: 매장 20대 가운데 4대). 영상 한 장에 한 번호만, 같은 번호는 [gapMs] 쉬었다가, [maxTries]번까지만 해요.
 */
class LineRescue(private val gapMs: Long = RESCUE_GAP_MS, private val maxTries: Int = RESCUE_MAX_TRIES) {
    private class State {
        var tries = 0
        var lastAt = Long.MIN_VALUE
        var sightings = 0
    }

    private val states = HashMap<String, State>()

    /** 보고서·시험용 줄: 다시 읽어 본 횟수와 줄 바코드가 나온 횟수(화면 스레드가 읽어요). */
    @Volatile var totalTries = 0
        private set

    @Volatile var totalFound = 0
        private set

    /**
     * 이번 영상 [found]([now] = 그 영상의 때, ms)에서 줄 바코드를 다시 찾아볼 번호와 그 기준([matrixAxis]). 없으면 null.
     * 줄 바코드가 이번 영상에 읽힌 번호는 본 횟수만 세요. 가장 덜 해 본 번호 먼저(같으면 먼저 나온 것).
     * [w] × [h] = 바로 선 영상의 크기(모르면 0). 완성본 검토 S5: 어림한 줄 바코드가 영상 밖으로 나가 있는 번호(라벨이 잘림)는 건너뛰어요([lineInFrame]).
     * 읽힐 수 없는데 해 보면 [maxTries]번을 다 써 버려서, 라벨이 다 보일 때 못 해요.
     */
    fun pick(found: List<RawRead>, now: Long, w: Int = 0, h: Int = 0): Pair<String, Axis>? {
        val lines = HashSet<String>()
        val squares = LinkedHashSet<String>()
        for (r in found) {
            val (brand, number) = phoneNumberOf(r.raw, r.format) ?: continue
            if (brand != "갤럭시") continue
            if (r.format == "DATA_MATRIX") squares += number else lines += number
        }
        for (n in lines) states.getOrPut(n) { State() }.sightings++
        var best: Pair<String, Axis>? = null
        var bestTries = Int.MAX_VALUE
        for (n in squares) {
            if (n in lines) continue
            val s = states.getOrPut(n) { State() }
            if (s.sightings >= RESCUE_SIGHTINGS || s.tries >= maxTries) continue
            if (s.lastAt != Long.MIN_VALUE && now - s.lastAt < gapMs) continue
            val axis = matrixAxis(found, n) ?: continue
            if (axis.length < RESCUE_MIN_L) continue
            if (w > 0 && h > 0 && !lineInFrame(axis, w, h)) continue
            if (s.tries < bestTries) {
                best = n to axis
                bestTries = s.tries
            }
        }
        return best
    }

    /** 번호 [number]를 [now]에 다시 읽어 봤어요([ok] = 그 번호의 줄 바코드가 나왔어요). */
    fun tried(number: String, now: Long, ok: Boolean) {
        val s = states.getOrPut(number) { State() }
        s.tries++
        s.lastAt = now
        totalTries++
        if (ok) {
            s.sightings++
            totalFound++
        }
    }
}
