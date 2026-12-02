package kr.goodphone.boxscan

import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** 사진 안의 사각형(왼쪽, 위, 오른쪽, 아래, 픽셀). */
data class Box(val l: Float, val t: Float, val r: Float, val b: Float) {
    val area: Float get() = (r - l) * (b - t)
}

/** 사진에서 잘라 읽을 조각. 읽을 때는 [scale]만큼 줄여요(메모리 아끼기). */
data class Tile(val x: Int, val y: Int, val w: Int, val h: Int, val scale: Float)

/** 카메라가 읽은 바코드 하나(사진 좌표). 훑기에서는 확정한 때([tMs], 시작부터 ms)도 남겨요. */
data class RawRead(val raw: String, val format: String, val box: Box, val tMs: Long? = null)

/**
 * 사진을 grid×grid 조각으로 [overlap] 비율만큼 겹치게 잘라요.
 * 첫 조각은 0에서, 마지막 조각은 사진 끝에서 끝나요.
 * 조각 넓이가 [maxPixels]보다 크면 scale < 1로 줄여서 읽어요.
 */
fun tiles(width: Int, height: Int, grid: Int, overlap: Float, maxPixels: Int = 4_000_000): List<Tile> {
    require(grid >= 1) { "grid는 1 이상이어야 해요" }
    val tw = min(width, ceil(width.toDouble() / grid * (1 + overlap)).toInt())
    val th = min(height, ceil(height.toDouble() / grid * (1 + overlap)).toInt())
    val pixels = tw.toFloat() * th.toFloat()
    val scale = if (pixels > maxPixels) sqrt(maxPixels / pixels) else 1f
    fun starts(full: Int, part: Int): List<Int> =
        if (grid == 1) listOf(0)
        else (0 until grid).map { i -> (i.toDouble() * (full - part) / (grid - 1)).roundToInt() }
    return starts(height, th).flatMap { y -> starts(width, tw).map { x -> Tile(x, y, tw, th, scale) } }
}

/** 조각 안 좌표(줄인 크기 기준)를 사진 좌표로 바꿔요. */
fun toPhoto(tile: Tile, box: Box): Box = Box(
    tile.x + box.l / tile.scale,
    tile.y + box.t / tile.scale,
    tile.x + box.r / tile.scale,
    tile.y + box.b / tile.scale,
)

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
    fun map(x: Float, y: Float): Pair<Float, Float> = when (((rotation % 360) + 360) % 360) {
        90 -> Pair(h - y, x)
        180 -> Pair(w - x, h - y)
        270 -> Pair(y, w - x)
        else -> Pair(x, y)
    }
    val (x1, y1) = map(box.l, box.t)
    val (x2, y2) = map(box.r, box.b)
    return Box(minOf(x1, x2), minOf(y1, y2), maxOf(x1, x2), maxOf(y1, y2))
}

/** 훑기: 바코드 가운데가 화면 가운데 [fraction] 네모 안에 있는지. */
fun inCenter(box: Box, w: Int, h: Int, fraction: Float = 0.6f): Boolean {
    val cx = (box.l + box.r) / 2
    val cy = (box.t + box.b) / 2
    val mx = w * (1 - fraction) / 2
    val my = h * (1 - fraction) / 2
    return cx in mx..(w - mx) && cy in my..(h - my)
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
