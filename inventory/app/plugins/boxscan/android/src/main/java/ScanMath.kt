package kr.goodphone.boxscan

import kotlin.math.abs

/** 사진 안의 사각형(왼쪽, 위, 오른쪽, 아래, 픽셀). */
data class Box(val l: Float, val t: Float, val r: Float, val b: Float) {
    val area: Float get() = (r - l) * (b - t)
}

/**
 * 바코드가 읽히는 방향: 바코드의 시작 쪽 가운데([x0], [y0])에서 끝 쪽 가운데([x1], [y1])로(그림 좌표, 픽셀).
 * 라벨이 어떻게 놓였든 같은 라벨의 상품 바코드는 번호 바코드의 이 방향을 기준으로 정해진 자리에 있어서, 그것을 찾는 기준이에요.
 */
data class Axis(val x0: Float, val y0: Float, val x1: Float, val y1: Float) {
    val length: Float get() = kotlin.math.hypot(x1 - x0, y1 - y0)
    val cx: Float get() = (x0 + x1) / 2f
    val cy: Float get() = (y0 + y1) / 2f

    /** 두 끝을 [f]로 옮긴 방향(그림을 돌리거나 키울 때 자리와 같이 옮겨요). */
    fun map(f: (Float, Float) -> Pair<Float, Float>): Axis {
        val (a, b) = f(x0, y0)
        val (c, d) = f(x1, y1)
        return Axis(a, b, c, d)
    }
}

/**
 * 엔진이 준 네 귀퉁이(바코드 자신의 방향으로 왼쪽 위, 오른쪽 위, 오른쪽 아래, 왼쪽 아래)에서 읽는 방향을 꺼내요:
 * 왼쪽 두 귀퉁이의 가운데 → 오른쪽 두 귀퉁이의 가운데.
 */
fun axisOf(tlx: Float, tly: Float, trx: Float, try_: Float, brx: Float, bry: Float, blx: Float, bly: Float): Axis =
    Axis((tlx + blx) / 2f, (tly + bly) / 2f, (trx + brx) / 2f, (try_ + bry) / 2f)

/**
 * 카메라가 읽은 바코드 하나(사진 좌표). 훑기에서는 확정한 때([tMs], 시작부터 ms)도 남겨요.
 * [axis]는 읽는 방향(엔진이 귀퉁이를 알려 줄 때만. 모르면 null).
 * [tall]은 옮기기([moved]) 전에 재 둔 [tallness]예요(옮긴 적이 있을 때만).
 */
data class RawRead(val raw: String, val format: String, val box: Box, val tMs: Long? = null, val axis: Axis? = null, val tall: Float? = null)

/** 바코드의 보이는 높이가 길이의 몇 배인지. 방향을 모르면 null. */
fun RawRead.tallness(): Float? {
    val a = axis?.takeIf { it.length > 1f } ?: return null
    // 감싼 사각형의 가로 + 세로 = (길이 + 높이) × (방향의 가로 몫 + 세로 몫)
    return tall ?: ((box.r - box.l + box.b - box.t) / (abs(a.x1 - a.x0) + abs(a.y1 - a.y0)) - 1f)
}

/**
 * 갤럭시 네모 코드(데이터매트릭스)의 위아래가 눌려 보이는 만큼(정면이면 1). 정사각형이라 라벨을 비스듬히 비춘 만큼 납작해 보이고, 옆에서 비추면
 * 길이가 눌려서 거꾸로 1보다 커요. 네모 코드가 아니거나 방향을 모르면 null.
 */
fun RawRead.flatness(): Float? = if (format == "DATA_MATRIX") tallness()?.coerceIn(0.3f, 1.6f) else null

/**
 * 점 하나를 옮기는 [f](그림을 돌리기·키우기·바로 세우기)로 자리와 방향을 함께 옮겨요.
 * 자리는 네 귀퉁이를 옮겨 감싸는 사각형이에요. 자리만 옮기고 방향을 그대로 두면 같은 라벨의 상품 바코드를 엉뚱한 쪽에서 찾아요.
 * 비스듬히 돌리면 감싸는 사각형이 바코드보다 커져서, 보이는 높이는 처음 상자로 재 둬요.
 */
fun RawRead.moved(f: (Float, Float) -> Pair<Float, Float>): RawRead {
    val corners = listOf(f(box.l, box.t), f(box.r, box.t), f(box.r, box.b), f(box.l, box.b))
    val moved = Box(corners.minOf { it.first }, corners.minOf { it.second }, corners.maxOf { it.first }, corners.maxOf { it.second })
    return copy(box = moved, axis = axis?.map(f), tall = tallness())
}

private fun centerInside(p: Box, q: Box): Boolean {
    val cx = (p.l + p.r) / 2
    val cy = (p.t + p.b) / 2
    return cx in q.l..q.r && cy in q.t..q.b
}

/** 같은 자리인지: 겹치는 비율(IoU) 0.3 이상이거나 한쪽 가운데가 다른 쪽 안. 러스트 `same_spot`과 같은 규칙이에요. */
fun sameSpot(a: Box, b: Box): Boolean {
    val iw = (minOf(a.r, b.r) - maxOf(a.l, b.l)).coerceAtLeast(0f)
    val ih = (minOf(a.b, b.b) - maxOf(a.t, b.t)).coerceAtLeast(0f)
    val inter = iw * ih
    val union = a.area + b.area - inter
    val iou = if (union > 0f) inter / union else 0f
    return iou >= 0.3f || centerInside(a, b) || centerInside(b, a)
}

/**
 * 겹친 조각에서 두 번 읽힌 같은 바코드는 상자가 가장 큰 것 하나만 남겨요.
 * 같은 모델 박스들의 모델·상품 바코드처럼 값이 같아도 자리가 다르면 따로 남겨요.
 */
fun dedup(reads: List<RawRead>): List<RawRead> {
    val out = mutableListOf<RawRead>()
    for (r in reads) {
        val i = out.indexOfFirst { it.raw.trim() == r.raw.trim() && sameSpot(it.box, r.box) }
        if (i < 0) out += r else if (r.box.area > out[i].box.area) out[i] = r
    }
    return out
}

/**
 * 훑기: 연속 [need] 프레임에 나온 값을 한 번만 알려줘요.
 * 알려 준 값이 [forgetAfter] 프레임 동안 안 보이면 잊어요. 다음 박스의 같은 모델 코드·상품 바코드도 다시 알려 주려고요.
 */
class StableFilter(val need: Int = 2, val forgetAfter: Int = 15) {
    private var streak = mapOf<String, Int>()
    private val reported = mutableSetOf<String>()
    private val absent = mutableMapOf<String, Int>()

    fun feed(frame: List<String>): List<String> {
        val now = frame.distinct()
        for (v in reported.toList()) {
            if (v in now) absent[v] = 0
            else {
                val n = (absent[v] ?: 0) + 1
                if (n >= forgetAfter) { reported.remove(v); absent.remove(v) } else absent[v] = n
            }
        }
        streak = now.associateWith { (streak[it] ?: 0) + 1 }
        return streak.filter { (v, n) -> n >= need && v !in reported }.keys.toList()
            .also { reported.addAll(it) }
    }
}

/**
 * 저장된 사진(가로 [w] × 세로 [h])이 EXIF로 [rotation]도(시계 방향) 돌려 봐야 바로 서는 경우,
 * 상자를 바로 선 사진의 좌표로 옮겨요. 라벨 묶기가 위아래로 쌓인 바코드를 기준으로 해서 꼭 필요해요.
 */
fun upright(box: Box, rotation: Int, w: Int, h: Int): Box {
    val map = uprightPoint(rotation, w, h)
    val (x1, y1) = map(box.l, box.t)
    val (x2, y2) = map(box.r, box.b)
    return Box(minOf(x1, x2), minOf(y1, y2), maxOf(x1, x2), maxOf(y1, y2))
}

/** [upright]의 점 하나짜리(읽는 방향도 같이 옮기려고): 가로 [w] × 세로 [h] 그림을 [rotation]도(시계 방향) 돌려 바로 세울 때. */
fun uprightPoint(rotation: Int, w: Int, h: Int): (Float, Float) -> Pair<Float, Float> = when (((rotation % 360) + 360) % 360) {
    90 -> { x, y -> Pair(h - y, x) }
    180 -> { x, y -> Pair(w - x, h - y) }
    270 -> { x, y -> Pair(y, w - x) }
    else -> { x, y -> Pair(x, y) }
}


/**
 * 폰을 든 방향(OrientationEventListener의 각도)을 카메라 회전 값(Surface.ROTATION_0..270 = 0..3)으로 바꿔요.
 * 화면은 세로로 고정이라, 폰을 눕혀 찍어도 사진의 '바로 선 방향'이 맞게 하려고 필요해요. 알 수 없으면(-1) null.
 */
fun rotationFor(degrees: Int): Int? = when {
    degrees < 0 -> null
    degrees % 360 in 45 until 135 -> 3
    degrees % 360 in 135 until 225 -> 2
    degrees % 360 in 225 until 315 -> 1
    else -> 0
}

/**
 * 지금 다시 걸어야 할 확대 배율. 필요 없으면 null.
 * 카메라가 영상을 보내기 전에 건 확대는 카메라가 취소하고 ×1로 되돌려요(0.0.6 사장님 화면 "확대 ×1.0").
 * 그래서 영상이 오는 동안 [wanted](원하는 배율: 처음 2배, 손으로 바꾸면 그 배율)와 지금 배율을 비교해, 다르면 다시 걸어요.
 * 폰이 할 수 있는 범위([min]~[max]) 안으로 맞춰요.
 */
fun zoomToApply(current: Float, min: Float, max: Float, wanted: Float): Float? {
    val target = wanted.coerceIn(min, maxOf(min, max))
    return if (kotlin.math.abs(target - current) < 0.05f) null else target
}

private fun isUpperAlnum(c: Char) = c in 'A'..'Z' || c in '0'..'9'
private fun allDigits(s: String) = s.isNotEmpty() && s.all { it in '0'..'9' }
private fun mixed(s: String) = s.any { it in 'A'..'Z' } && s.any { it in '0'..'9' }

/**
 * "더 가까이" 안내를 띄울지 정해요(프레임마다 한 번씩).
 * 라벨의 다른 바코드(IMEI·EID·상품 바코드)는 보이는데 폰 번호가 [waitMs] 넘게 안 나오면 띄워요.
 * 아이폰 일련번호 바코드는 줄이 가늘어서 다른 바코드보다 가까이 가야 읽혀요(0.0.8 사장님 화면).
 * 번호가 나오거나, 바코드가 [goneMs] 넘게 안 보이면(라벨에서 떠남) 내려요. 잠깐 놓친 프레임은 넘어가요.
 */
class CloserHint(private val waitMs: Long = 1500, private val goneMs: Long = 1000) {
    private var since = -1L
    private var lastSeen = -1L

    fun feed(nowMs: Long, sawBarcode: Boolean, sawNumber: Boolean): Boolean {
        if (sawNumber) {
            since = -1
            lastSeen = nowMs
            return false
        }
        if (sawBarcode) {
            lastSeen = nowMs
            if (since < 0) since = nowMs
        } else if (since >= 0 && nowMs - lastSeen > goneMs) {
            since = -1
        }
        return since >= 0 && nowMs - since >= waitMs
    }
}

/**
 * 안 읽힌 영상을 사진첩에 남길지(시험용). "더 가까이" 안내가 떠 있을 때만, [gapMs]에 한 장, 한 번 찍기에 [max]장까지.
 * 앱이 실제로 본 영상을 그대로 받아서, 같은 엔진으로 여기서 다시 읽어 보려고 남겨요(0.0.9 사장님 화면).
 */
class FrameSavePolicy(private val max: Int = 6, private val gapMs: Long = 3000) {
    private var count = 0
    private var last = Long.MIN_VALUE / 2
    val saved: Int get() = count

    fun shouldSave(nowMs: Long, closerOn: Boolean): Boolean {
        if (!closerOn || count >= max || nowMs - last < gapMs) return false
        count++
        last = nowMs
        return true
    }
}

/** 카메라 영상의 밝기(Y) 평면을 빈칸 없이 [width]×[height] 바이트로 옮겨요(줄 끝 빈칸은 빼요). */
fun packRows(buf: java.nio.ByteBuffer, rowStride: Int, width: Int, height: Int): ByteArray {
    val out = ByteArray(width * height)
    val src = buf.duplicate()
    val base = src.position()
    for (y in 0 until height) {
        src.position(base + y * rowStride)
        src.get(out, y * width, width)
    }
    return out
}

/** Code 39 글자표(값 0~42 순서). */
private const val CODE39 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%"

/**
 * 삼성 박스 바코드(줄 바코드·데이터매트릭스)의 끝 글자가 맞는 검사 글자인지:
 * 앞 글자들의 Code 39 값을 더해 43으로 나눈 나머지 자리의 글자예요(mod 43). 사장님 박스 6개 모델, 바코드 10개 모두 맞았어요.
 */
fun samsungCheckOk(v: String): Boolean {
    if (v.length < 2) return false
    var sum = 0
    for (c in v.substring(0, v.length - 1)) {
        val i = CODE39.indexOf(c)
        if (i < 0) return false
        sum += i
    }
    return CODE39[sum % 43] == v.last()
}

/**
 * 바코드 하나가 폰클 번호면 (브랜드, 번호). 아니면 null.
 * 러스트 `goodphone-core`의 `number_of`와 같은 규칙이에요. 찍는 화면에 "몇 대"를 바로 보여 주고
 * 새 폰일 때만 '삑' 하려고 둬요. 최종 판정(보고서·화면 카드)은 러스트가 해요.
 */
fun phoneNumberOf(raw: String, format: String): Pair<String, String>? {
    // 갤럭시 끝 검사 글자는 빈칸일 수도 있어서, 앞뒤 공백을 지우지 않은 값으로 먼저 봐요.
    val exact = raw.uppercase()
    if (exact.any { it.code > 127 }) return null
    when (format) {
        // 갤럭시 데이터매트릭스: 영어 3자 + 7자리 + 검사 글자
        "DATA_MATRIX" -> return if (exact.length == 11 && exact.substring(0, 3).all { it in 'A'..'Z' } &&
            allDigits(exact.substring(3, 10)) && samsungCheckOk(exact)
        ) Pair("갤럭시", exact.substring(3, 10)) else null
        "QR_CODE", "AZTEC", "PDF417" -> return null
    }
    // 갤럭시 줄 바코드: 영어로 시작 … + 7자리 + 검사 글자(숫자·영어 또는 - . 빈칸 $ / + %)
    val n = exact.length
    if (n in 12..20 && exact[0] in 'A'..'Z' && exact.substring(0, n - 1).all(::isUpperAlnum) &&
        allDigits(exact.substring(n - 8, n - 1)) && samsungCheckOk(exact)
    ) return Pair("갤럭시", exact.substring(n - 8, n - 1))
    val v = raw.trim().uppercase()
    if (v.isEmpty() || !v.all(::isUpperAlnum)) return null
    // 아이폰: "S" + 10자리, 옛 아이폰은 "S" + 12자리
    if ((v.length == 11 || v.length == 13) && v[0] == 'S' && mixed(v.substring(1))) return Pair("아이폰", v.substring(1))
    return null
}
