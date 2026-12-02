package kr.goodphone.boxscan

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.sin

/** 여러 번 읽은 결과. [reads]의 자리는 원래 그림 좌표, [skew]는 잰 기울기(도), [passes]는 실제로 한 읽기들(시험용 표시). */
class LabelRead(val reads: List<RawRead>, val skew: Float, val passes: List<String>)

fun hasPhoneNumber(reads: List<RawRead>): Boolean = reads.any { phoneNumberOf(it.raw, it.format) != null }

/**
 * 라벨(또는 사진)을 차례로 읽어요: ① 그대로 ② 기울었으면 곧게 세워서 ③ 2배로 키워서 ④ 3배로([maxUp]까지).
 * 줄 바코드는 3~4도만 기울어도, 또 줄 하나가 2픽셀이 안 돼도 엔진이 못 읽어요. 세우고 키우면 읽혀요
 * (기울인 실제 라벨 그림 88장: 그대로 11장 → 세워서 71장 → 2배 86장 → 3배 87장).
 * [all] = false(찍는 화면): 폰 번호가 나오면 바로 멈춰요. true(사진): 끝까지 다 하고 합쳐요(사진에 박스가 여러 개일 수 있어요).
 * [decode]는 엔진(그림 → 읽은 바코드, 그 그림의 좌표). 읽은 자리는 원래 그림 좌표로 되돌려요. 같은 값은 한 번만 넣어요.
 */
fun readLabel(src: Luma, maxUp: Int, all: Boolean, decode: (Luma) -> List<RawRead>): LabelRead {
    val merged = mutableListOf<RawRead>()
    val passes = mutableListOf<String>()

    /** 한 번 읽은 것을 보태고, 이제 멈춰도 되는지 돌려줘요. */
    fun add(name: String, found: List<RawRead>, back: (Box) -> Box): Boolean {
        passes += name
        for (r in found) if (merged.none { it.raw == r.raw }) merged += r.copy(box = back(r.box))
        return !all && hasPhoneNumber(merged)
    }

    if (add("그대로", decode(src)) { it }) return LabelRead(merged, 0f, passes)
    val (upright, skew) = src.deskewed()
    val turned = upright !== src
    val unturn: (Box) -> Box = if (turned) { b -> unrotate(b, skew, src.w, src.h) } else { b -> b }
    if (turned && add("곧게", decode(upright), unturn)) return LabelRead(merged, skew, passes)
    for (n in 2..maxUp) {
        val big = upright.upscaled(n)
        val f = n.toFloat()
        if (add("${n}배", decode(big)) { b -> unturn(Box(b.l / f, b.t / f, b.r / f, b.b / f)) }) return LabelRead(merged, skew, passes)
    }
    // 사진만: 조금만 기운 그림(4도 안쪽, 엔진이 그대로도 읽는 범위)은 돌리면서 생기는 흐림이 손해일 수 있어서,
    // 돌리지 않은 원본을 키운 것도 읽어요(카톡으로 줄어든 사진 48장 시험에서 1장 더 읽혔어요).
    if (all && turned && abs(skew) < 4f) {
        for (n in 2..maxUp) {
            val f = n.toFloat()
            add("원본 ${n}배", decode(src.upscaled(n))) { b -> Box(b.l / f, b.t / f, b.r / f, b.b / f) }
        }
    }
    return LabelRead(merged, skew, passes)
}

/**
 * [Luma.rotated]로 [deg]도 돌린 그림에서 읽은 자리([box])를, 돌리기 전 그림(가로 [srcW] × 세로 [srcH]) 좌표로 되돌려요.
 * 네 귀퉁이를 되돌려서 그것을 감싸는 사각형을 돌려줘요.
 */
fun unrotate(box: Box, deg: Float, srcW: Int, srcH: Int): Box {
    if (abs(deg) < 0.05f) return box
    val rad = Math.toRadians(deg.toDouble())
    val c = cos(rad)
    val s = sin(rad)
    val ow = ceil(abs(srcW * c) + abs(srcH * s) - 1e-4).toInt().coerceAtLeast(1)
    val oh = ceil(abs(srcW * s) + abs(srcH * c) - 1e-4).toInt().coerceAtLeast(1)
    val cxIn = (srcW - 1) / 2.0
    val cyIn = (srcH - 1) / 2.0
    val cxOut = (ow - 1) / 2.0
    val cyOut = (oh - 1) / 2.0
    var l = Float.MAX_VALUE
    var t = Float.MAX_VALUE
    var r = -Float.MAX_VALUE
    var b = -Float.MAX_VALUE
    for ((x, y) in listOf(box.l to box.t, box.r to box.t, box.r to box.b, box.l to box.b)) {
        val dx = x - cxOut
        val dy = y - cyOut
        val xi = (c * dx - s * dy + cxIn).toFloat()
        val yi = (s * dx + c * dy + cyIn).toFloat()
        l = minOf(l, xi); r = maxOf(r, xi); t = minOf(t, yi); b = maxOf(b, yi)
    }
    return Box(l, t, r, b)
}

/**
 * [upright]의 반대: 바로 선 영상의 상자를 카메라가 준 영상(가로 [w] × 세로 [h], [rotation]도 돌려야 바로 섬)의 좌표로.
 */
fun toSensor(box: Box, rotation: Int, w: Int, h: Int): Box {
    fun map(x: Float, y: Float): Pair<Float, Float> = when (((rotation % 360) + 360) % 360) {
        90 -> Pair(y, h - x)
        180 -> Pair(w - x, h - y)
        270 -> Pair(w - y, x)
        else -> Pair(x, y)
    }
    val (x1, y1) = map(box.l, box.t)
    val (x2, y2) = map(box.r, box.b)
    return Box(minOf(x1, x2), minOf(y1, y2), maxOf(x1, x2), maxOf(y1, y2))
}

/**
 * 화면의 가이드 네모([guide], 화면 픽셀)를 분석 영상에서 자를 범위(카메라가 준 영상 좌표)로 바꿔요.
 * 미리보기는 폭을 화면 폭([viewW])에 맞춰 왼쪽 위에 붙어 있고, 분석 영상은 같은 장면이에요
 * (세로로 든 폰: 카메라 영상 가로 [sensorW] × 세로 [sensorH]를 [rotation]도 돌린 것이 화면에 보여요). 영상 밖은 잘라 내요.
 */
fun guideToSensor(guide: Box, viewW: Float, sensorW: Int, sensorH: Int, rotation: Int): Box {
    val sideways = ((rotation % 180) + 180) % 180 != 0
    val uprightW = (if (sideways) sensorH else sensorW).toFloat()
    val uprightH = (if (sideways) sensorW else sensorH).toFloat()
    val k = uprightW / viewW
    val box = Box(
        (guide.l * k).coerceIn(0f, uprightW), (guide.t * k).coerceIn(0f, uprightH),
        (guide.r * k).coerceIn(0f, uprightW), (guide.b * k).coerceIn(0f, uprightH),
    )
    return toSensor(box, rotation, sensorW, sensorH)
}

/**
 * 가이드 네모(화면 좌표). 카메라가 보이는 자리([areaTop]~[areaBottom]: 위 안내 줄 아래부터 아래 칸 위까지)에서
 * 가운데보다 조금 위에 둬요. 폭은 화면의 92%, 높이는 폭의 45%(라벨 한 장이 들어가는 모양). 자리가 좁으면 높이를 줄여요.
 */
fun guideBox(viewW: Float, areaTop: Float, areaBottom: Float): Box {
    val w = viewW * 0.92f
    val room = (areaBottom - areaTop).coerceAtLeast(0f)
    val h = minOf(w * 0.45f, room * 0.9f)
    val l = (viewW - w) / 2f
    val t = areaTop + (room - h) * 0.4f
    return Box(l, t, l + w, t + h)
}

/**
 * 카메라 영상의 밝기(Y) 평면에서 네모([left],[top], [width]×[height])만 꺼내 밝기 그림으로 만들어요.
 * 줄 끝 빈칸(줄 간격 [rowStride] > 폭)은 건너뛰어요.
 */
fun packRegion(buf: java.nio.ByteBuffer, rowStride: Int, left: Int, top: Int, width: Int, height: Int): Luma {
    val out = ByteArray(width * height)
    val src = buf.duplicate()
    val base = src.position()
    for (y in 0 until height) {
        src.position(base + (top + y) * rowStride + left)
        src.get(out, y * width, width)
    }
    return Luma(width, height, out)
}

/**
 * 화면(가로 [viewW] × 세로 [viewH])에 실제로 보이는 미리보기의 폭. 미리보기(세로/가로 = [aspect])는 왼쪽 위에 붙어서
 * 폭을 맞추거나, 화면이 낮으면(폴드 안쪽 화면, 화면 나누기) 높이를 맞춰요. 가이드 네모·음영·자르기는 이 폭을 기준으로 해요.
 */
fun shownPreviewWidth(viewW: Float, viewH: Float, aspect: Float): Float =
    if (viewW <= 0f || viewH <= 0f || aspect <= 0f) 0f else minOf(viewW, viewH / aspect)
