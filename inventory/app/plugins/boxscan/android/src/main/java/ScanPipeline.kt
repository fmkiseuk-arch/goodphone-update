package kr.goodphone.boxscan

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.sin

/**
 * 여러 번 읽은 결과. [reads]의 자리는 원래 그림 좌표, [skew]는 실제로 돌린 각도(도, 안 돌렸으면 0),
 * [passes]는 실제로 한 읽기들, [measured]는 처음 잰 기울기(시험용 표시).
 */
class LabelRead(val reads: List<RawRead>, val skew: Float, val passes: List<String>, val measured: Float = 0f)

/** 엔진에 보여 줄 그림 하나. [back]은 그 그림의 점을 원래 그림의 점으로. */
class LabelPicture(val luma: Luma, val back: (Float, Float) -> Pair<Float, Float>)

/** [src]를 [deg]도 곧게 세우면서 [n]배로 키운 그림(한 번의 표본으로. 두 번 하면 흐려져요). */
fun labelPicture(src: Luma, deg: Float, n: Int): LabelPicture {
    val back = unrotatePoint(deg, src.w, src.h)
    return LabelPicture(src.rotated(deg, n)) { x, y -> back(x / n, y / n) }
}

fun hasPhoneNumber(reads: List<RawRead>): Boolean = reads.any { phoneNumberOf(it.raw, it.format) != null }

/** 사진: 세울 각도가 이 각도(도) 안쪽이면 헷갈리는 범위라, 세운 것과 세우지 않은 것을 둘 다 읽어요. */
const val BOTH_DEG = 4f

/**
 * 라벨(또는 사진)을 차례로 읽어요. 줄 바코드는 3~4도만 기울어도, 또 줄 하나가 2픽셀이 안 돼도 엔진이 못 읽어요.
 * ① 그대로 ② 기울기를 재서
 *   - 거의 곧으면([STRAIGHT_DEG] 안쪽): 돌리지 않고 **2배**로 키워서
 *   - 기울었으면: **곧게 세우면서 2배**로(한 번의 표본으로. 두 번 하면 흐려져요). 큰 사진([maxUp] = 1)은 키우지 않고 세우기만.
 * [all] = false(찍는 화면): 둘 중 하나만 하고, 폰 번호가 나오면 바로 멈춰요(다음 영상에서 또 읽으니까요).
 * [all] = true(사진): 끝까지 다 하고 합쳐요. 헷갈리는 범위([BOTH_DEG] 안쪽)에서는 두 가지를 다 읽어요.
 * (실제 라벨 그림으로 잰 것: 곧은 아이폰 라벨 120장 86 → 106~109장, 카톡 크기 사진 48장 37 → 44장, 기울인 88장 87 → 88장.)
 * [decode]는 엔진(그림 → 읽은 바코드, 그 그림의 좌표). 읽은 자리는 원래 그림 좌표로 되돌려요.
 * 같은 값이 같은 자리에서 또 읽히면 한 번만 넣어요(자리가 다르면 따로: 같은 모델 박스들의 상품 바코드).
 * [shown]에는 보여 준 그림들을 담아요: 막대만 먼저 읽고 같은 그림에서 네모 코드를 이어서 읽을 때 다시 만들지 않게요.
 * [again]은 2배로 키운 그림 가운데 가장 잘 선 것(돌렸으면 돌린 것)을 한 번 더 볼 때: 사진은 한 장이 20MB까지 가서, 들고 있지 않고 그 그림이 있을 때 불러요.
 * [stop]이 참이 되면 다음 일을 시작하지 않고 그만둬요(기울기를 재고 그림을 돌리는 일이 읽기보다 오래 걸려요).
 */
fun readLabel(
    src: Luma,
    maxUp: Int,
    all: Boolean,
    shown: MutableList<LabelPicture>? = null,
    again: ((LabelPicture) -> Unit)? = null,
    stop: () -> Boolean = { false },
    decode: (Luma) -> List<RawRead>,
): LabelRead {
    val merged = mutableListOf<RawRead>()
    val passes = mutableListOf<String>()

    /** 그림을 읽어서 보태고(자리와 읽는 방향은 원래 그림으로), 이제 멈춰도 되는지 돌려줘요. */
    fun add(name: String, picture: LabelPicture, best: Boolean = false): Boolean {
        val found = decode(picture.luma)
        shown?.add(picture)
        passes += name
        for (r in found) {
            val mapped = r.moved(picture.back)
            if (merged.none { it.raw == r.raw && sameSpot(it.box, mapped.box) }) merged += mapped
        }
        if (best) again?.invoke(picture)
        return (!all && hasPhoneNumber(merged)) || stop()
    }

    if (add("그대로", labelPicture(src, 0f, 1))) return LabelRead(merged, 0f, passes)
    val first = src.skewDegrees()
    if (stop()) return LabelRead(merged, 0f, passes, first)
    val straight = abs(first) < STRAIGHT_DEG
    val enlarge = maxUp >= 2
    // 세울 각도. 찍는 화면에서 곧은 그림은 세우지 않으니 다시 재지 않아요(시간을 아껴요).
    val angle = if (straight && !(all && enlarge)) 0f else src.refineSkew(first)
    if (stop()) return LabelRead(merged, 0f, passes, first)
    val canTurn = abs(angle) >= 0.3f
    var used = 0f

    fun plain(): Boolean = add("2배", labelPicture(src, 0f, 2), best = !canTurn)

    fun turned(): Boolean {
        used = angle
        return if (enlarge) add("곧게 2배", labelPicture(src, angle, 2), best = true) else add("곧게", labelPicture(src, angle, 1))
    }

    if (!straight && canTurn) {
        if (turned()) return LabelRead(merged, used, passes, first)
        if (all && enlarge && abs(angle) < BOTH_DEG) plain()
    } else {
        if (enlarge && plain()) return LabelRead(merged, used, passes, first)
        if (all && enlarge && canTurn) turned()
    }
    return LabelRead(merged, used, passes, first)
}

/**
 * [Luma.rotated]로 [deg]도 돌린 그림에서 읽은 자리([box])를, 돌리기 전 그림(가로 [srcW] × 세로 [srcH]) 좌표로 되돌려요.
 * 네 귀퉁이를 되돌려서 그것을 감싸는 사각형을 돌려줘요.
 */
fun unrotate(box: Box, deg: Float, srcW: Int, srcH: Int): Box = RawRead("", "", box).moved(unrotatePoint(deg, srcW, srcH)).box

/** [unrotate]의 점 하나짜리(읽는 방향도 같이 되돌리려고): [deg]도 돌린 그림의 점을 돌리기 전 그림(가로 [srcW] × 세로 [srcH])의 점으로. */
fun unrotatePoint(deg: Float, srcW: Int, srcH: Int): (Float, Float) -> Pair<Float, Float> {
    if (abs(deg) < 0.05f) return { x, y -> Pair(x, y) }
    val rad = Math.toRadians(deg.toDouble())
    val c = cos(rad)
    val s = sin(rad)
    val ow = ceil(abs(srcW * c) + abs(srcH * s) - 1e-4).toInt().coerceAtLeast(1)
    val oh = ceil(abs(srcW * s) + abs(srcH * c) - 1e-4).toInt().coerceAtLeast(1)
    val cxIn = (srcW - 1) / 2.0
    val cyIn = (srcH - 1) / 2.0
    val cxOut = (ow - 1) / 2.0
    val cyOut = (oh - 1) / 2.0
    return { x, y ->
        val dx = x - cxOut
        val dy = y - cyOut
        Pair((c * dx - s * dy + cxIn).toFloat(), (s * dx + c * dy + cyIn).toFloat())
    }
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
